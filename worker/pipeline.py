"""O laço: uma linha da fila, do link ao que fica gravado, e o que acontece quando falha.

Este é o único lugar do projeto que chama `extracao.extrair`, e por isso é aqui que moram
dois argumentos que nenhuma outra task montava: `etiquetas` (o conjunto fechado, lido do
banco uma vez por passada) e `idioma` (o que o Whisper detectou).

Três regras que o módulo inteiro orbita:

1. **Uma passada toca cada linha no máximo uma vez.** Falha transitória devolve a linha para
   `pending`, e `pending` não é fim de fila: sem memória do que já foi tocado, a mesma
   passada reivindicaria a linha de novo e gastaria as três tentativas de uma vez.
2. **O diretório de trabalho sempre morre**, inclusive quando a extração explode. É o
   `finally`, e é por isso que há dois testes de artefato.
3. **Falha determinística não vira tentativa.** Erro de schema, de parse, de credencial e de
   cobrança dão o mesmo resultado na segunda vez; insistir é jogar fora download e CPU.
"""
import json
import logging
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import pydantic
from supabase import Client

from worker import db, extracao, gravacao, midia, transcricao
from worker.config import Config
from worker.extracao import ReceitaExtraida
from worker.modelo_local import ErroModeloLocal

log = logging.getLogger("worker.pipeline")

_MAX_MENSAGEM = 200  # a mensagem vai para `import_queue.error`, que a tela de importar mostra
_ERRO_NAO_PREVISTO = "erro não previsto no worker; veja o log da passada"


@dataclass(frozen=True)
class Etapas:
    """As três etapas caras, injetáveis. Em produção são as de verdade (`ETAPAS_PADRAO`);
    nos testes, fakes — não porque mock seja melhor, mas porque um teste não pode baixar um
    vídeo, carregar o Whisper nem rodar um modelo de 4B."""
    baixar: Callable
    transcrever: Callable
    extrair: Callable


ETAPAS_PADRAO = Etapas(baixar=midia.baixar, transcrever=transcricao.transcrever,
                       extrair=extracao.extrair)


def etiquetas_do_banco(cli: Client) -> list[str]:
    """O conjunto fechado de etiquetas. `extrair` descarta o que o modelo devolver fora
    dele, então não passar isto (ou passar `[]`) descarta 100% das etiquetas em silêncio.

    Lido UMA vez por passada: são 7 linhas que não mudam enquanto o worker roda.
    """
    return [l["name"] for l in cli.table("tags").select("name").execute().data]


# --- classificação do erro ---

def e_permanente(erro: BaseException) -> bool:
    """Tentar de novo produziria o mesmo resultado?

    Permanente: o que o yt-dlp já classificou assim, erro de schema/parse (o modelo devolveu
    "4 a 6" para um `int | None`, e devolverá de novo), e os status de credencial e cobrança
    — um `400 ... credit balance is too low` não melhora na segunda tentativa.
    Transitório: rede, I/O, runtime do modelo. Errar para transitório custa uma tentativa;
    errar para permanente custa a receita — mas com três tentativas, errar para transitório
    num erro determinístico custa três downloads e três transcrições.
    """
    if isinstance(erro, midia.FalhaDownload):
        return erro.permanente
    if isinstance(erro, (pydantic.ValidationError, ErroModeloLocal, json.JSONDecodeError)):
        return True
    # Duck-typing do `status_code` para não casar com a hierarquia de exceções do SDK:
    # 400 (saldo), 401 (chave inválida), 402, 403 (sem permissão).
    return getattr(erro, "status_code", None) in (400, 401, 402, 403)


def _mensagem(erro: BaseException) -> str:
    """A mensagem que a tela de importar vai mostrar. A do yt-dlp já vem pronta e vale
    inteira; a das outras leva o nome do tipo, e só a primeira linha (um `ValidationError`
    tem parágrafos)."""
    if isinstance(erro, midia.FalhaDownload):
        return erro.mensagem[:_MAX_MENSAGEM]
    primeira = (str(erro).strip().splitlines() or [""])[0]
    return f"{type(erro).__name__}: {primeira}".strip(": ")[:_MAX_MENSAGEM]


# --- o que o guarda e o adaptador registraram ---

def _lista(nomes) -> str:
    return ", ".join(nomes) if nomes else "(nenhuma)"


def registrar_observacoes(url: str, receita: ReceitaExtraida) -> None:
    """O log de uma receita extraída. Não é diagnóstico genérico: o limiar do guarda da
    evidência foi calibrado contra fonte sintética, e este é o único instrumento que vai dar
    a taxa real de null falso quando a fila de verdade rodar. Sem ele a primeira
    recalibração não tem dado nenhum, e a dona não tem como saber por que uma receita
    apareceu sem medida.

    Os campos são atributos privados da `ReceitaExtraida` (fora do schema, para o modelo não
    os alcançar): lidos direto do objeto, porque `model_dump()` não os carrega.
    """
    log.info(
        "%s: %d ingrediente(s); imagens não lidas: %d; quantidades zeradas: %s; "
        "unidades zeradas: %s; porção zerada: %s",
        url, len(receita.ingredients), receita.imagens_ignoradas,
        _lista(receita.quantidades_zeradas), _lista(receita.unidades_zeradas),
        "sim" if receita.servings_zerado else "não",
    )
    # O que o MODELO dissera, não a receita já degradada: depois do guarda a quantidade é
    # `None` e não explica null nenhum. `saida_do_modelo` é a cópia de antes do guarda.
    cru = {i.canonical_name: i for i in receita.saida_do_modelo.ingredients}
    for nome in [*receita.quantidades_zeradas, *receita.unidades_zeradas]:
        ing = cru.get(nome)
        if ing is not None:
            log.info("%s: o guarda zerou %s; o modelo dissera quantity=%s unit=%s raw_text=%r",
                     url, nome, ing.quantity, ing.unit, ing.raw_text)
    if receita.servings_zerado:
        log.info("%s: o guarda zerou a porção; o modelo dissera servings=%s",
                 url, receita.saida_do_modelo.servings)
    if receita.numeros_no_preparo_sem_fonte:
        # INSTRUMENTO, não guarda: o texto foi gravado como veio. `instructions` é o único campo
        # com número sem rede mecânica e é o que ela lê em voz alta na cozinha ("asse 30 min a
        # 180 graus" sobre uma fonte que disse "asse até dourar"), então o que falta para decidir
        # o que fazer é a taxa — e esta linha é a única fonte dela.
        log.info("%s: o modo de preparo traz número que a fonte não diz: %s. Não mexi no texto "
                 "(instrumento, não guarda): é medida para a recalibração da regra nº 1.",
                 url, ", ".join(f"{n:g}" for n in receita.numeros_no_preparo_sem_fonte))
    if receita.imagens_ignoradas:
        log.warning("%s: %d imagens chegaram e o modelo não as leu — se a receita veio magra, "
                    "é por isso (carrossel só com imagem precisa de legenda colada)",
                    url, receita.imagens_ignoradas)


# --- o circuito de uma linha ---

def _ha_fonte(texto: str | None, legenda: str | None, imagens) -> bool:
    """O LLM só é pulado quando não há nem transcrição útil, nem legenda, nem imagem. Com
    legenda a chamada acontece com `texto=None` e a legenda como única fonte — é o caso do
    carrossel e o do vídeo em espanhol cuja receita está escrita embaixo."""
    return extracao.tem_conteudo(texto) or extracao.tem_conteudo(legenda) or bool(imagens)


def _extrair_da_midia(item_midia, etapas: Etapas):
    """Devolve `(texto_util, transcricao_bruta, idioma, imagens, legenda)`.

    A transcrição bruta é guardada mesmo quando não serve: é ela que a tela mostra quando
    oferece colar a legenda à mão. O texto útil é o que vai para o modelo — transcrição de
    música ou de áudio estrangeiro não vai, porque viraria receita plausível e errada.
    """
    if isinstance(item_midia, midia.Slideshow):
        # Carrossel não tem áudio: não há o que transcrever.
        return None, None, None, item_midia.imagens, item_midia.legenda
    resultado = etapas.transcrever(item_midia.caminho_audio)
    util = resultado.texto if transcricao.util(resultado) else None
    # O idioma só acompanha a transcrição que FICOU. Descartado o áudio — música, ou fala em outra
    # língua —, o que sobra como fonte é a legenda, e dizer ao modelo "a fonte está em espanhol"
    # por causa de uma música espanhola num vídeo brasileiro fazia o modo de preparo sair em
    # espanhol a partir de uma legenda em português. Era o caso da mousse proteica de chocolate.
    # Sem idioma, o modelo lê o idioma da legenda sozinho — mesma razão da linha ~251.
    return util, resultado.texto, (resultado.idioma if util else None), None, item_midia.legenda


def processar_link(cli: Client, item: db.ItemFila, cfg: Config, *, etiquetas: list[str],
                   etapas: Etapas | None = None, cliente=None) -> str:
    """O circuito inteiro de uma linha da fila. Devolve como a linha foi fechada:
    `done`, `failed` ou `pending` (devolvida para a fila).

    `etiquetas` é keyword obrigatória pelo mesmo motivo que em `extrair`: esquecê-la tem de
    ser um `TypeError` barulhento, não uma receita sem etiqueta para sempre.
    """
    etapas = etapas or ETAPAS_PADRAO
    destino = Path(cfg.dir_trabalho) / item.id
    legenda = None  # pode já estar lida quando a falha vem depois do download
    try:
        try:
            # O `mkdir` está DENTRO do try: a linha já está `processing`, e disco cheio ou
            # `dir_trabalho` não gravável sob systemd levantaria aqui, abortando a passada
            # com a linha presa — a porta que sobrou do mesmo defeito da gravação.
            destino.mkdir(parents=True, exist_ok=True)
            item_midia = etapas.baixar(item.url, destino, cfg)
            texto, bruta, idioma, imagens, legenda = _extrair_da_midia(item_midia, etapas)
            if _ha_fonte(texto, legenda, imagens):
                receita = etapas.extrair(texto=texto, imagens=imagens, legenda=legenda, cfg=cfg,
                                         etiquetas=etiquetas, idioma=idioma, cliente=cliente)
            else:
                # Nem áudio aproveitável nem legenda: a receita nasce `incomplete` com a
                # transcrição guardada, que é o estado em que a tela oferece colar a legenda.
                log.info("%s: sem transcrição útil e sem legenda — não chamei o modelo", item.url)
                receita = ReceitaExtraida(receita_encontrada=False)
            gravacao.gravar(cli, url=item.url, extraida=receita, transcricao=bruta,
                            legenda=legenda)
            registrar_observacoes(item.url, receita)
            db.concluir(cli, item.id)
            return "done"
        except KeyboardInterrupt:
            # Ela VAI interromper uma passada de horas. Sem isto a linha fica `processing`
            # até a varredura da passada seguinte, e nesse meio tempo a tela mostra
            # "processando" sem erro e sem botão. `devolver_abandonadas` é a mesma varredura
            # (a interrompida é, por definição, a única em `processing`), e ela não gasta
            # tentativa — interrupção da dona não é tentativa queimada.
            log.warning("%s: interrompida; devolvendo para a fila", item.url)
            db.devolver_abandonadas(cli)
            raise
        except Exception as erro:
            # A gravação está DENTRO do try de propósito: se ela explodir no meio, a linha
            # tem de voltar para a fila. Deixá-la `processing` seria prendê-la para sempre —
            # `processing` não é reivindicável, e a tela só devolve para `pending` o que
            # falhou. A reextração é idempotente, então tentar de novo é seguro.
            return _fechar_falha(cli, item, erro, cfg=cfg, legenda=legenda)
    finally:
        # Vale para todos os caminhos, inclusive a falha: o vídeo baixado é lixo de ~5 MB
        # por link e não há nada nele que a próxima tentativa aproveite.
        shutil.rmtree(destino, ignore_errors=True)


def _fechar_falha(cli: Client, item: db.ItemFila, erro: BaseException, *, cfg: Config,
                  legenda: str | None) -> str:
    """Fecha a linha que falhou e, quando é o fim dela, garante a receita para a dona colar
    a transcrição à mão — é a última faixa da home, a que precisa dela."""
    mensagem = _mensagem(erro)
    permanente = e_permanente(erro)
    if permanente:
        log.warning("%s: falha permanente — %s", item.url, mensagem)
        db.falhar(cli, item.id, mensagem, permanente=True)
    elif item.attempts + 1 >= cfg.max_tentativas:
        log.warning("%s: falha transitória na última tentativa — %s", item.url, mensagem)
        db.esgotar(cli, item.id, mensagem)
    else:
        log.warning("%s: falha transitória, volta para a fila — %s", item.url, mensagem)
        db.devolver_para_fila(cli, item.id, mensagem)
        return "pending"
    gravacao.registrar_falha(cli, url=item.url, legenda=legenda)
    return "failed"


def processar_transcricao_colada(cli: Client, receita: dict, cfg: Config, *,
                                 etiquetas: list[str], etapas: Etapas | None = None,
                                 cliente=None) -> str:
    """A segunda fila: receita cujo áudio não deu em nada e cuja transcrição ela colou à mão.
    Não baixa nem transcreve nada — o texto já está no banco.

    Não há tentativa a gastar aqui (a linha não tem `attempts`): se a extração falhar, a
    receita sai de `processing` e volta a ser um caso para a dona, que pode colar de novo.
    """
    etapas = etapas or ETAPAS_PADRAO
    url = receita["source_url"]
    texto, legenda = receita["raw_transcript"], receita["caption"]
    try:
        if _ha_fonte(texto, legenda, None):
            # `idioma=None`: o Whisper não rodou, e inventar um idioma seria pior que não dizer.
            extraida = etapas.extrair(texto=texto, imagens=None, legenda=legenda, cfg=cfg,
                                      etiquetas=etiquetas, idioma=None, cliente=cliente)
        else:
            extraida = ReceitaExtraida(receita_encontrada=False)
        # `transcricao=None`: com `transcript_pasted_at` preenchido o texto é dela, e `gravar`
        # não o sobrescreve de propósito.
        gravacao.gravar(cli, url=url, extraida=extraida, transcricao=None, legenda=legenda)
        registrar_observacoes(url, extraida)
        return "done"
    except KeyboardInterrupt:
        # Mesmo motivo de `processar_link`: a receita interrompida ficaria "sendo extraída"
        # na tela, sem nada que a mova.
        log.warning("%s: interrompida; devolvendo para a fila", url)
        db.devolver_abandonadas(cli)
        raise
    except Exception as erro:
        # Gravação inclusa, pelo mesmo motivo de `processar_link`: sem isto a receita ficaria
        # `processing` para sempre — `processing` não é reivindicável, então ela nunca mais
        # seria processada nem apareceria como falha para a dona colar de novo.
        #
        # A linha abaixo diz mais do que o erro de propósito: `registrar_falha` só marca
        # `failed` quando não há ingrediente a perder de vista (ruling 17); numa receita que já
        # tem ingrediente o status volta a refleti-los, e aí **esta linha é o único lugar onde o
        # fracasso aparece** — a tela de importar não mostra receita, e a da receita não mostra
        # erro. Guardar o motivo na tela precisaria de coluna nova em `recipes`, que é decisão
        # de produto e não conserto; fica registrado como dívida.
        log.warning("%s: a transcrição colada não virou receita — %s. Se esta receita já tiver "
                    "ingrediente, o status volta a refleti-los em vez de virar `failed`, e aí "
                    "esta linha do log é o único lugar em que esta falha aparece: a tela não "
                    "mostra nada.", url, _mensagem(erro))
        gravacao.registrar_falha(cli, url=url, legenda=legenda)
        return "failed"


# --- a passada ---

def _desistir_da_linha(cli: Client, url: str, fechar) -> str:
    """Último recurso: uma linha explodiu de um jeito que o processamento não previu.

    `processar_link` já trata toda exceção da parte dele, então o que chega aqui vem da própria
    escrita de fechamento — ou é um defeito nosso que só aquela linha dispara. Nos dois casos a
    **passada não pode morrer**, e o motivo forte não é perder uma passada: é que, se o defeito
    for daquela linha, ela mata toda passada futura **no mesmo ponto** (a varredura a devolve
    para `pending`, a reivindicação a pega de novo por ser a mais antiga, e o processo repete),
    e as outras 87 nunca mais são processadas. Uma linha envenenada entope a fila inteira.

    Marcar como `failed` em vez de devolver para `pending` é de propósito, pelo mesmo motivo:
    devolvida, ela repetiria o mesmo erro para sempre.

    Se nem marcar der certo — é o caso em que o próprio banco está fora —, a linha fica
    `processing` e a varredura da passada seguinte a pega. O id já está em `vistos`, então esta
    passada segue em frente de qualquer jeito; e se o banco estiver mesmo fora, a próxima
    reivindicação levanta e a passada morre ali, que é o certo.
    """
    log.exception("%s: erro não previsto; desisto desta linha e sigo para a próxima", url)
    try:
        fechar()
    except Exception:
        log.exception("%s: nem a marcação de falha funcionou; fica para a varredura", url)
    return "failed"


def drenar_uma_vez(cli: Client, cfg: Config, *, etapas: Etapas | None = None,
                   cliente=None) -> tuple[int, int]:
    """Drena as duas filas até as duas estarem vazias. Devolve `(processadas, falhadas)`.

    Cada linha é tocada no máximo uma vez por passada (regra 1 do módulo), e as duas filas
    cumprem isso do mesmo jeito: um conjunto de ids já tocados, passado como `ignorar` para a
    reivindicação. A fila das transcrições coladas vem primeiro porque é barata — não baixa nem
    transcreve nada — e porque é a fila em que a dona acabou de agir e está esperando o
    resultado.
    """
    # Varredura primeiro: com um worker só, qualquer linha em `processing` é de uma passada
    # que morreu sem fechá-la, e não há ninguém para fechá-la depois. Ver
    # `db.devolver_abandonadas`, inclusive o aviso para quem puser um segundo worker.
    abandonadas = db.devolver_abandonadas(cli)
    if abandonadas:
        log.warning("%d linha(s) presa(s) em processing de uma passada anterior: "
                    "devolvidas para a fila", abandonadas)
    etiquetas = etiquetas_do_banco(cli)   # uma vez por passada, não por item
    processadas = falhadas = 0

    # `vistos` nas DUAS filas, e aqui ele é no-op hoje: receita que volta de `gravar` nunca
    # fica `pending` (o status recalculado é complete/incomplete/failed), então esta fila não
    # se realimenta dentro da passada. Ele está aqui porque esse invariante mora em OUTRO
    # módulo, e invariante de outro módulo não é proteção: é uma aposta. Um ramo `pending`
    # futuro em `gravacao._recalcular_status` — mudança inocente, dois módulos de distância —
    # faria a passada girar para sempre nesta receita, e laço infinito não falha: trava.
    coladas_vistas: set[str] = set()
    while (colada := db.reivindicar_transcricao_colada(
            cli, ignorar=coladas_vistas)) is not None:
        coladas_vistas.add(colada["id"])   # antes de processar, como na fila dos links
        try:
            estado = processar_transcricao_colada(cli, colada, cfg, etiquetas=etiquetas,
                                                  etapas=etapas, cliente=cliente)
        except Exception:
            # `Exception`, não `BaseException`: o `Ctrl-C` tem de continuar subindo.
            estado = _desistir_da_linha(
                cli, colada["source_url"],
                lambda: gravacao.registrar_falha(cli, url=colada["source_url"],
                                                 legenda=colada["caption"]))
        processadas, falhadas = _contar(estado, processadas, falhadas)

    vistos: set[str] = set()
    while (item := db.reivindicar_da_fila(cli, ignorar=vistos)) is not None:
        vistos.add(item.id)   # antes de processar: é o que garante que a passada anda
        try:
            estado = processar_link(cli, item, cfg, etiquetas=etiquetas, etapas=etapas,
                                    cliente=cliente)
        except Exception:
            estado = _desistir_da_linha(
                cli, item.url,
                lambda: db.falhar(cli, item.id, _ERRO_NAO_PREVISTO, permanente=True))
        processadas, falhadas = _contar(estado, processadas, falhadas)

    if processadas or falhadas:
        log.info("passada encerrada: %d processada(s), %d falhada(s)", processadas, falhadas)
    return processadas, falhadas


def _contar(estado: str, processadas: int, falhadas: int) -> tuple[int, int]:
    return (processadas + 1, falhadas) if estado == "done" else (processadas, falhadas + 1)
