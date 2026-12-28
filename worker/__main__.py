"""O comando: `python -m worker` faz uma passada; `--watch` repete a cada `intervalo_s`.

A primeira coisa que ele faz é conferir que há um modelo de extração utilizável, ANTES de
reivindicar o primeiro item da fila. Sem essa checagem, uma variável de ambiente esquecida
faria o worker baixar e transcrever cada vídeo (minutos de CPU por link) para só então
chamar uma API sem saldo e marcar a linha como falha: a fila inteira viraria `failed` depois
de horas de trabalho, e a dona abriria o site com 88 receitas dizendo "não consegui extrair".
"""
import argparse
import logging
import sys
import time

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


def construir_cliente(cfg: Config, modelo: str):
    """O cliente de extração. `None` faz `extrair` montar o da Anthropic por conta própria;
    é o caminho pago, e só se tiver sido pedido."""
    if modelo == "anthropic":
        return None
    return modelo_local.ClienteLocal(caminho=cfg.caminho_modelo.expanduser())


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
    except ErroDeConfiguracao as erro:
        print(f"worker: {erro}", file=sys.stderr)
        return 2
    cliente = construir_cliente(cfg, args.modelo)
    cli = db.cliente(cfg)
    try:
        while True:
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
