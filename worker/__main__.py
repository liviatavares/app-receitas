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

**Na partida e no meio do `--watch` ela termina diferente, e isso é decidido, não acidental.**
Na partida: saída 2, que o `RestartPreventExitStatus=2` do serviço systemd trata como recusa
deliberada e não reinicia. No meio do `--watch`: `ERROR` no log, a passada é pulada e o worker
continua de pé, com recuo exponencial entre as tentativas.

O argumento é a inconsistência que havia aqui dentro. Duas condições externas e recuperáveis
derrubam uma passada do `--watch`: banco fora (a exceção escapa, o processo morre com código 1
e o systemd o traz de volta, e quando o banco voltar a fila drena sozinha) e diretório fora
(saía com 2, e o serviço morria de vez). A segunda é a MAIS recuperável das duas — `chmod`
desfeito, disco esvaziado, mount que voltou — e era a tratada como fatal. A assimetria não foi
decidida, caiu, e caiu no lado em que a tela não grita: `import_queue` continua inteira, os
pendentes continuam pendentes, e nada avisa que ninguém está drenando.

O recuo existe porque o conserto ingênuo importava, dobrado, o problema que o
`RestartPreventExitStatus=2` evita: um `ERROR` a cada 30 s indefinidamente é mais ruidoso que
o laço de reinício a cada 60 s. Dobrando a espera a cada recusa seguida, com teto, o journal
ganha um punhado de linhas em vez de duas por minuto, e a mensagem que ela precisa ler continua
sendo a primeira e a mais recente.
"""
import argparse
import logging
import sys
import time
from pathlib import Path

from worker import config, db, modelo_local, pipeline
from worker.config import Config

log = logging.getLogger("worker")

# Teto do recuo entre passadas recusadas. Dez minutos: longo o bastante para o journal não
# encher (são ~6 linhas por hora no pior caso) e curto o bastante para a passada voltar
# sozinha logo depois de ela consertar a permissão, sem precisar reiniciar o serviço.
TETO_DO_RECUO_S = 600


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
    recusas = 0   # passadas recusadas em sequência; zera na primeira que der certo
    try:
        while True:
            # A cada passada, não só na partida: sob `--watch` o diretório pode deixar de ser
            # gravável DEPOIS (disco enchendo, permissão mudada), e aí o defeito volta inteiro
            # — `OSError` por link, transitório, fila inteira em `failed`. São três syscalls
            # contra um lote de mais de uma hora.
            #
            # O `try` é estreito de propósito, em volta desta chamada só: `verificar_dir_trabalho`
            # é a única `ErroDeConfiguracao` levantada dentro do laço (o modelo é conferido
            # antes dele), então o contrato da partida — saída 2, palavra por palavra — não é
            # tocado, inclusive para quem roda `python -m worker` avulso.
            try:
                verificar_dir_trabalho(cfg)
            except ErroDeConfiguracao as erro:
                if not args.watch:
                    # Passada avulsa: não há passada seguinte a esperar, então recusar é sair.
                    print(f"worker: {erro}", file=sys.stderr)
                    return 2
                recusas += 1
                # O expoente para no teto junto com a espera: a contagem continua subindo
                # porque o log diz "a 37ª seguida", mas `2 ** 37` não precisa ser calculado.
                espera = min(cfg.intervalo_s * 2 ** min(recusas, 20), TETO_DO_RECUO_S)
                log.error("passada recusada (%d seguida(s)): %s Tento de novo em %d s; o "
                          "serviço continua de pé.", recusas, erro, espera)
                dormir(espera)
                continue
            if recusas:
                log.info("o diretório de trabalho voltou a ser gravável depois de %d passada(s) "
                         "recusada(s); drenando de novo", recusas)
                recusas = 0
            processadas, falhadas = pipeline.drenar_uma_vez(cli, cfg, cliente=cliente)
            if not args.watch:
                # Numa passada avulsa com a fila vazia o log não diria nada, e ficar sem
                # resposta nenhuma parece defeito. Esta linha é a resposta.
                print(f"worker: {processadas} processada(s), {falhadas} falhada(s)")
                return 0
            dormir(cfg.intervalo_s)
    except KeyboardInterrupt:
        # Ctrl-C no meio da espera é como se sai do --watch, não um erro.
        print("worker: encerrado", file=sys.stderr)
        return 0


if __name__ == "__main__":
    raise SystemExit(principal())
