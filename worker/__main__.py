"""O comando: `python -m worker` faz uma passada; `--watch` repete a cada `intervalo_s`.

A primeira coisa que ele faz é conferir as **pré-condições da passada inteira**, ANTES de
reivindicar o primeiro item: um modelo de extração que carrega, e um diretório de trabalho em
que dê para escrever. As duas são condição do lote, não propriedade de um link, e por isso são
recusadas aqui com saída 2 em vez de viradas em falha de cada linha.

O motivo é medido, nos dois casos. Sem a checagem do modelo, uma variável de ambiente
esquecida faria o worker baixar e transcrever cada vídeo (minutos de CPU por link) para só
então chamar uma API sem saldo. Sem a checagem do diretório, `dir_trabalho` não gravável vira
`OSError` por link — que é transitório, logo três tentativas — e a fila inteira termina
`failed` em três passadas (pouco mais de um minuto em `--watch`), com as 88 receitas criadas e
nenhum download jamais tentado. Nos dois casos ela abriria o site com 88 receitas dizendo "não
consegui extrair", e nos dois casos nada havia de errado com os links.

A checagem do diretório se repete a cada passada, não só na partida: sob `--watch` ele pode
deixar de ser gravável depois de o worker já estar de pé.
"""
import argparse
import logging
import sys
import time
from pathlib import Path

from worker import config, db, modelo_local, pipeline
from worker.config import Config


class ErroDeConfiguracao(RuntimeError):
    pass


def verificar_backend(cfg: Config, modelo: str) -> None:
    """Há de onde extrair? Falha cedo, alto e sem tocar na fila: zero item reivindicado,
    zero tentativa gasta, zero linha marcada `failed`.

    Isto não mora em `config.carregar()` de propósito: a configuração é lida também pelos
    testes que não extraem nada, e quebrá-los seria pior.
    """
    if modelo == "anthropic":
        return  # escolha explícita de quem quer pagar; o silêncio é que não pode levar lá
    if cfg.caminho_modelo is None:
        raise ErroDeConfiguracao(
            "falta RECEITAS_MODELO_GGUF: o caminho do arquivo .gguf do modelo local de "
            "extração (copie .env.worker.example para .env.worker e preencha). "
            "Para usar a API da Anthropic, que é paga, peça por escrito: --modelo anthropic."
        )
    if not cfg.caminho_modelo.expanduser().is_file():
        raise ErroDeConfiguracao(
            f"RECEITAS_MODELO_GGUF aponta para {cfg.caminho_modelo}, que não existe no disco. "
            "Baixe o peso (ver a seção 'O worker' no README) ou corrija o caminho."
        )


def verificar_dir_trabalho(cfg: Config) -> None:
    """Dá para escrever em `dir_trabalho`? Pré-condição da passada, pelo mesmo motivo do peso.

    Não basta `mkdir(exist_ok=True)`: num diretório que já existe e não é gravável o `mkdir`
    passa liso e a falha reaparece por link, que é exatamente o que esta checagem existe para
    impedir. Então a prova é escrever: um arquivo sonda, criado e apagado.

    O que ela NÃO prova: que há espaço para o lote. A sonda tem 2 bytes, e cada vídeo baixa
    uns 5 MB. Disco que enche no meio da passada ainda gasta tentativa da linha da vez — é o
    custo que o ruling do R3 aceitou por escrito, e o conserto de verdade é o disjuntor, que
    está registrado como dívida.
    """
    caminho = Path(cfg.dir_trabalho)
    try:
        caminho.mkdir(parents=True, exist_ok=True)
        sonda = caminho / ".escrita-ok"
        sonda.write_bytes(b"ok")
        # `missing_ok`: com um segundo worker (que o contrato não tem, mas a docstring de
        # `db.devolver_abandonadas` prevê que alguém vá pôr), a sonda do outro já pode ter
        # sumido — e `FileNotFoundError` É `OSError`, então sem isto o worker sairia com 2
        # dizendo "confira a permissão" num diretório perfeitamente gravável.
        sonda.unlink(missing_ok=True)
    except OSError as erro:
        raise ErroDeConfiguracao(
            f"não consigo escrever no diretório de trabalho {caminho} "
            f"({type(erro).__name__}: {erro}). É onde o áudio de cada vídeo é baixado antes de "
            "ser transcrito. Confira a permissão e o espaço em disco. Nenhum item da fila foi "
            "tocado."
        ) from erro


def construir_cliente(cfg: Config, modelo: str):
    """O cliente de extração. `None` faz `extrair` montar o da Anthropic por conta própria;
    é o caminho pago, e só se tiver sido pedido."""
    if modelo == "anthropic":
        return None
    return modelo_local.ClienteLocal(caminho=cfg.caminho_modelo.expanduser())


def carregar_backend(cliente) -> None:
    """Carrega o peso AGORA, antes de a fila ser tocada.

    `verificar_backend` só vê que o arquivo existe, e o `ClienteLocal` carrega
    preguiçosamente — no primeiro pedido. Um `.gguf` truncado (download interrompido) ou
    corrompido passa pela checagem e só explode **depois** do primeiro download e da primeira
    transcrição, com um erro do llama.cpp que `pipeline.e_permanente` não reconhece: logo
    transitório, logo três tentativas por link, logo 264 ciclos de download e transcrição
    para a fila inteira terminar em `failed`. É o mesmo desastre que a checagem existe para
    impedir, entrando por outra porta.

    Carregar custa segundos, uma vez por processo, e o modelo fica quente para a primeira
    receita — não é só checagem, é trabalho adiantado.
    """
    if cliente is None:
        return  # --modelo anthropic: não há peso local a carregar
    try:
        cliente.carregar_modelo()
    except Exception as erro:
        raise ErroDeConfiguracao(
            f"o modelo local não carregou: {type(erro).__name__}: {erro}. O arquivo existe, "
            "mas o llama.cpp não o aceitou — download truncado ou peso corrompido. Baixe o "
            "`.gguf` de novo (ver a seção 'O worker' no README). Nenhum item da fila foi tocado."
        ) from erro


def _argumentos(argv):
    p = argparse.ArgumentParser(
        prog="python -m worker",
        description="Drena a fila de importação: baixa, transcreve e extrai cada link.")
    p.add_argument("--watch", action="store_true",
                   help="fica rodando, uma passada a cada intervalo (Ctrl-C para sair)")
    p.add_argument("--modelo", choices=("local", "anthropic"), default="local",
                   help="onde extrair. 'local' usa o .gguf de RECEITAS_MODELO_GGUF (padrão); "
                        "'anthropic' usa a API paga, e só se for pedido assim.")
    return p.parse_args(argv)


def principal(argv=None, *, dormir=time.sleep) -> int:
    args = _argumentos(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    # O supabase-py fala HTTP por httpx, que registra UMA linha INFO por requisição — são
    # dezenas por receita. Sem isto o log que importa (o que o guarda zerou) fica ilegível.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    cfg = config.carregar()
    try:
        verificar_backend(cfg, args.modelo)
        verificar_dir_trabalho(cfg)
        cliente = construir_cliente(cfg, args.modelo)
        # Antes de `db.cliente`, de propósito: nada que possa recusar a extração pode
        # acontecer depois de a primeira linha estar reivindicada.
        carregar_backend(cliente)
    except ErroDeConfiguracao as erro:
        print(f"worker: {erro}", file=sys.stderr)
        return 2
    cli = db.cliente(cfg)
    try:
        while True:
            # A cada passada, não só na partida: sob `--watch` o diretório pode deixar de ser
            # gravável DEPOIS (disco enchendo, permissão mudada), e aí o defeito volta inteiro
            # — `OSError` por link, transitório, fila inteira em `failed`. São três syscalls
            # contra um lote de mais de uma hora.
            verificar_dir_trabalho(cfg)
            processadas, falhadas = pipeline.drenar_uma_vez(cli, cfg, cliente=cliente)
            if not args.watch:
                # Numa passada avulsa com a fila vazia o log não diria nada, e ficar sem
                # resposta nenhuma parece defeito. Esta linha é a resposta.
                print(f"worker: {processadas} processada(s), {falhadas} falhada(s)")
                return 0
            dormir(cfg.intervalo_s)
    except ErroDeConfiguracao as erro:
        # Pré-condição que caiu no meio do `--watch`: sai com 2 do mesmo jeito, que é o que o
        # `RestartPreventExitStatus=2` do serviço systemd já trata.
        print(f"worker: {erro}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        # Ctrl-C no meio da espera é como se sai do --watch, não um erro.
        print("worker: encerrado", file=sys.stderr)
        return 0


if __name__ == "__main__":
    raise SystemExit(principal())
