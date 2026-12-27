"""Extração da receita por LLM. O modelo extrai; nunca escreve."""
import base64
from pathlib import Path

import anthropic
from pydantic import BaseModel, PrivateAttr

from worker import prompts
from worker.config import Config

MODELO = "claude-opus-5-5"

_TIPOS_IMAGEM = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
                 ".webp": "image/webp", ".gif": "image/gif"}

# Marcadores do pedido. O adaptador local os usa para saber o que o pedido traz de fonte
# (a lista de etiquetas vai sempre, mas nao e texto para extrair) e para tirar o aviso de imagens.
PREFIXO_LEGENDA = "Legenda da publicação:"
PREFIXO_TRANSCRICAO = "Transcrição:"
AVISO_IMAGENS = "As imagens acima são os slides do carrossel, em ordem."


class IngredienteExtraido(BaseModel):
    canonical_name: str
    raw_text: str | None = None
    quantity: float | None = None
    unit: str | None = None
    optional: bool = False


class ReceitaExtraida(BaseModel):
    receita_encontrada: bool
    title: str | None = None
    servings: int | None = None
    instructions: str | None = None
    ingredients: list[IngredienteExtraido] = []
    tags: list[str] = []

    # Quantas imagens chegaram e NAO foram lidas (modelo so de texto). Atributo privado de
    # proposito: fora do schema, o modelo nao o ve nem o preenche; quem o escreve e o nosso
    # codigo, depois do parse (em extrair). Quem chama le `receita.imagens_ignoradas`.
    _imagens_ignoradas: int = PrivateAttr(default=0)

    @property
    def imagens_ignoradas(self) -> int:
        return self._imagens_ignoradas


def _bloco_imagem(caminho: Path) -> dict:
    tipo = _TIPOS_IMAGEM.get(caminho.suffix.lower(), "image/jpeg")
    dados = base64.standard_b64encode(caminho.read_bytes()).decode("ascii")
    return {"type": "image", "source": {"type": "base64", "media_type": tipo, "data": dados}}


def tem_conteudo(texto: str | None) -> bool:
    """Ha letra ou digito? Espaco, pontuacao, emoji e caractere invisivel nao sao fonte."""
    return bool(texto) and any(c.isalnum() for c in texto)


def _texto_do_pedido(texto, legenda, idioma, etiquetas, tem_imagens) -> str:
    partes = []
    if idioma:
        partes.append(f"Idioma detectado da fonte: {idioma}. Extraia nesse idioma, sem traduzir.")
    partes.append("Etiquetas existentes (lista fechada): " + (", ".join(etiquetas) or "(nenhuma)"))
    if legenda:
        partes.append(f"{PREFIXO_LEGENDA}\n{legenda}")
    if texto:
        partes.append(f"{PREFIXO_TRANSCRICAO}\n{texto}")
    if tem_imagens:
        partes.append(AVISO_IMAGENS)
    return "\n\n".join(partes)


def extrair(
    *,
    texto: str | None,
    imagens: list[Path] | None,
    legenda: str | None,
    cfg: Config,
    etiquetas: list[str],
    idioma: str | None = None,
    cliente=None,
) -> ReceitaExtraida:
    """`etiquetas` é o conjunto fechado que existe no banco; `idioma` o detectado pelo Whisper."""
    imagens = list(imagens or [])[: cfg.max_imagens]
    if not (texto and texto.strip()) and not imagens and not (legenda and legenda.strip()):
        # Só pula a chamada quando não há transcrição útil, imagem nem legenda: a legenda sozinha
        # pode trazer a receita inteira (Reel só de música).
        return ReceitaExtraida(receita_encontrada=False)

    blocos = [_bloco_imagem(i) for i in imagens]  # imagens antes do texto
    blocos.append({"type": "text", "text": _texto_do_pedido(texto, legenda, idioma, etiquetas, bool(imagens))})

    # Quem decide se ha de onde extrair e esta funcao, uma vez, pelo conteudo. O cliente que nao
    # le imagem (o local) nao pode ser chamado sem texto util: fingir que leu os slides seria inventar.
    if not getattr(cliente, "le_imagens", True) and not (tem_conteudo(texto) or tem_conteudo(legenda)):
        vazia = ReceitaExtraida(receita_encontrada=False)
        vazia._imagens_ignoradas = len(imagens)
        return vazia

    cliente = cliente or anthropic.Anthropic()
    resposta = cliente.messages.parse(
        model=MODELO,
        max_tokens=16000,
        output_format=ReceitaExtraida,
        output_config={"effort": "medium"},
        system=prompts.SISTEMA_EXTRACAO,
        messages=[{"role": "user", "content": blocos}],
    )
    resultado = resposta.parsed_output
    # O cliente da Anthropic le imagem de verdade e nao tem o atributo: nada ignorado.
    resultado._imagens_ignoradas = getattr(resposta, "imagens_ignoradas", 0)

    # Etiqueta fora do conjunto existente é descartada aqui, não confiada ao modelo.
    permitidas = set(etiquetas)
    resultado.tags = [t for t in resultado.tags if t in permitidas]
    return resultado
