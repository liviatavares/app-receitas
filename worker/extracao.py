"""Extração da receita por LLM. O modelo extrai; nunca escreve."""
import base64
from pathlib import Path

import anthropic
from pydantic import BaseModel, PrivateAttr

from worker import evidencia, prompts
from worker.config import Config

MODELO = "claude-opus-5-5"

_TIPOS_IMAGEM = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
                 ".webp": "image/webp", ".gif": "image/gif"}

# Marcadores do pedido. So montam o texto enviado (e o adaptador local tira o aviso de imagens);
# quem decide se ha fonte e extrair(), por conteudo, nao por estes marcadores.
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

    # O que o guarda da regra nº 1 zerou, pelo mesmo motivo e pelo mesmo mecanismo: nome
    # canônico de cada ingrediente que perdeu a quantidade (quantas e quais) ou só a unidade,
    # e se a porção caiu. Guarda que zera em silêncio é tão ruim quanto a invenção que previne.
    _quantidades_zeradas: list[str] = PrivateAttr(default_factory=list)
    _unidades_zeradas: list[str] = PrivateAttr(default_factory=list)
    _servings_zerado: bool = PrivateAttr(default=False)
    # INSTRUMENTO, não guarda: números presentes no modo de preparo e ausentes da fonte.
    # `instructions` é o único campo com número que não tem rede mecânica e é o mais visível da
    # tela (renderizado literal em `receita/[id]/page.tsx`), então "asse 30 min a 180 graus"
    # sobre uma fonte que disse "asse até dourar" chega à cozinha. Zerar o preparo inteiro por
    # causa de um número seria perder um preparo bom — remédio pior que a doença —, então aqui
    # só se mede: sem medida não há decisão, e com medida a decisão fica para depois da carga.
    _numeros_no_preparo_sem_fonte: list[float] = PrivateAttr(default_factory=list)
    # O que o modelo tinha devolvido antes de o guarda degradar. Existe porque, sem isso,
    # quem medir a saída de `extrair` passa a medir o guarda e não o modelo — a bateria `llm`
    # é justamente isso. Vale também no log: "o modelo disse 1 litro" é o que explica o null.
    _saida_do_modelo: "ReceitaExtraida | None" = PrivateAttr(default=None)

    @property
    def imagens_ignoradas(self) -> int:
        return self._imagens_ignoradas

    @property
    def quantidades_zeradas(self) -> list[str]:
        return self._quantidades_zeradas

    @property
    def unidades_zeradas(self) -> list[str]:
        return self._unidades_zeradas

    @property
    def servings_zerado(self) -> bool:
        return self._servings_zerado

    @property
    def numeros_no_preparo_sem_fonte(self) -> list[float]:
        return self._numeros_no_preparo_sem_fonte

    @property
    def saida_do_modelo(self) -> "ReceitaExtraida":
        """A saída crua do modelo. É ela, não `self`, que mede o modelo."""
        return self._saida_do_modelo or self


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
    # Quem decide se ha de onde extrair e esta funcao, uma vez, pelo CONTEUDO (letra ou digito), para
    # qualquer cliente. Sem texto util so ha o que extrair se o cliente le imagem e ha imagens; o que
    # nao le (o local) nao pode ser chamado: fingir que leu os slides seria inventar.
    le_imagens = getattr(cliente, "le_imagens", True)
    if not (tem_conteudo(texto) or tem_conteudo(legenda)) and not (imagens and le_imagens):
        vazia = ReceitaExtraida(receita_encontrada=False)
        vazia._imagens_ignoradas = 0 if le_imagens else len(imagens)
        return vazia

    blocos = [_bloco_imagem(i) for i in imagens]  # imagens antes do texto
    blocos.append({"type": "text", "text": _texto_do_pedido(texto, legenda, idioma, etiquetas, bool(imagens))})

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

    # O guarda da regra nº 1, no mesmo passo de "limpar o que o modelo devolveu" e para todo
    # cliente: quantidade, unidade e porção sem evidência na fonte viram null. Degrada, nunca
    # rejeita. A fonte são as duas (transcrição e legenda); só imagem não dá o que comparar.
    evidencia.aplicar(resultado, fonte="\n".join(p for p in (legenda, texto) if p))
    return resultado
