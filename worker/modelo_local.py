"""Adaptador de modelo local (llama.cpp) para o encaixe `cliente=` de `extracao.extrair`.

Oferece so a superficie que `extrair` usa do cliente Anthropic: `cliente.messages.parse(...)`
devolvendo algo com `.parsed_output`. A decodificacao e restrita ao schema (gramatica GBNF),
entao o modelo nao consegue sair do formato; o que ele escreve DENTRO do formato e o que os
testes `llm` medem.
"""
import json
import os
from dataclasses import dataclass
from pathlib import Path

from worker import extracao
from worker.extracao import ReceitaExtraida


# Este modelo omite campo opcional por atacado (instructions null em 25 de 25 receitas). Modos:
#   None               : instructions opcional, como no schema do Pydantic (comportamento antigo);
# O PADRAO e "anulavel" (medido, task-4b-report.md, rodada de correcao 2): com o tipo so string o
# modelo escrevia o TEXTO "null" para dizer "sem preparo"; com string-ou-null ele emite null de
# verdade. "nao_vazio" e "vazio_permitido" ficam so para reproduzir a tabela e NAO tratam esse
# texto: nao os use em producao.
#   "nao_vazio"        : obrigatorio e com ao menos 1 caractere (nao ha como dizer "sem preparo");
#   "vazio_permitido"  : obrigatorio, mas "" e aceito e volta None (preserva "a fonte nao disse").
#   "anulavel"         : obrigatorio, tipo string OU null (o modelo diz "ausente" com um null de verdade).
MODOS_INSTRUCTIONS = (None, "nao_vazio", "vazio_permitido", "anulavel")


class ErroModeloLocal(RuntimeError):
    pass


@dataclass
class RespostaLocal:
    parsed_output: ReceitaExtraida
    # Quantos blocos de imagem chegaram e foram descartados: o modelo de texto nao os viu.
    # Quem le a receita nao pode supor que ela veio dos slides.
    imagens_ignoradas: int = 0


def _tem_fonte(texto_do_pedido: str) -> bool:
    return extracao.PREFIXO_LEGENDA in texto_do_pedido or extracao.PREFIXO_TRANSCRICAO in texto_do_pedido


class _Mensagens:
    def __init__(self, cliente: "ClienteLocal"):
        self._cliente = cliente

    def parse(self, *, model, max_tokens, output_format, output_config, system, messages):
        # `model` e `output_config` (esforco) existem so por compatibilidade com a chamada
        # Anthropic: localmente o modelo e o do arquivo .gguf e nao ha esforco. Sao IGNORADOS.
        blocos = messages[0]["content"]
        imagens = sum(1 for b in blocos if b["type"] == "image")
        pedido = "\n\n".join(b["text"] for b in blocos if b["type"] == "text")
        pedido = pedido.replace(extracao.AVISO_IMAGENS, "").strip()  # nao diga ao modelo que ha imagens

        if not _tem_fonte(pedido):
            # So havia imagens: nao ha de onde extrair, e fingir que leu seria inventar.
            resposta = RespostaLocal(output_format(receita_encontrada=False), imagens)
        else:
            resposta = RespostaLocal(self._cliente._pedir(system, pedido, output_format, max_tokens), imagens)
        self._cliente.ultima_resposta = resposta
        return resposta


class ClienteLocal:
    def __init__(self, *, llama=None, caminho: Path | None = None, temperatura: float = 0.0,
                 semente: int = 0, schema_estrito: bool = False,
                 limites_de_lista: dict[str, int] | None = None, modo_instructions: str | None = "anulavel",
                 n_ctx: int = 8192, n_threads: int | None = None):
        self._llama = llama
        self._caminho = caminho
        self._temperatura = temperatura
        self._semente = semente
        self._schema_estrito = schema_estrito
        if modo_instructions not in MODOS_INSTRUCTIONS:
            raise ValueError(f"modo_instructions invalido: {modo_instructions!r}; use um de {MODOS_INSTRUCTIONS}")
        self._modo_instructions = modo_instructions
        self._limites_de_lista = limites_de_lista or {}
        self._n_ctx = n_ctx
        self._n_threads = n_threads or os.cpu_count() or 4
        self.ultima_resposta: RespostaLocal | None = None
        self.messages = _Mensagens(self)

    def carregar_modelo(self):
        if self._llama is None:
            if not self._caminho:
                raise ErroModeloLocal("caminho do modelo ausente: defina RECEITAS_MODELO_GGUF")
            from llama_cpp import Llama  # import tardio: pesado, e nao existe nos testes com fake
            self._llama = Llama(model_path=str(self._caminho), n_ctx=self._n_ctx,
                                n_threads=self._n_threads, seed=self._semente, verbose=False)
        return self._llama

    def _schema(self, output_format) -> dict:
        schema = output_format.model_json_schema()
        if self._schema_estrito:
            # raw_text e o campo de auditoria da quantidade, mas e opcional no schema (espelha o
            # banco). Na decodificacao restrita o modelo o omitiria (null) em todo ingrediente:
            # aqui ele vira obrigatorio, so para o modelo. "Sem trecho a citar, nao ha ingrediente."
            ing = schema["$defs"]["IngredienteExtraido"]
            ing["required"] = sorted({*ing.get("required", []), "raw_text"})
            ing["properties"]["raw_text"] = {"type": "string", "title": "Raw Text"}
        if self._modo_instructions:
            schema["required"] = sorted({*schema.get("required", []), "instructions"})
            propriedade = {"type": "string", "title": "Instructions"}
            if self._modo_instructions == "anulavel":
                propriedade = {"anyOf": [{"type": "string"}, {"type": "null"}], "title": "Instructions"}
            if self._modo_instructions == "nao_vazio":
                propriedade["minLength"] = 1
            schema["properties"]["instructions"] = propriedade
        # Teto de itens por lista (campo -> maximo): evita array que a gramatica nunca fecha.
        for campo, maximo in self._limites_de_lista.items():
            schema["properties"][campo]["maxItems"] = maximo
        return schema

    def _pedir(self, system: str, pedido: str, output_format, max_tokens: int):
        saida = self.carregar_modelo().create_chat_completion(
            messages=[{"role": "system", "content": system}, {"role": "user", "content": pedido}],
            response_format={"type": "json_object", "schema": self._schema(output_format)},
            temperature=self._temperatura,
            seed=self._semente,
            max_tokens=min(max_tokens, self._n_ctx // 2),
        )
        escolha = saida["choices"][0]
        if escolha["finish_reason"] == "length":
            raise ErroModeloLocal("resposta cortada pelo limite de tokens: JSON incompleto")
        receita = output_format.model_validate(json.loads(escolha["message"]["content"]))
        if self._modo_instructions:
            # Obrigatorio na gramatica nao e verdade na fonte: vazio e "sem preparo", e sem
            # receita nao ha preparo (o texto de enchimento que a gramatica exigiu e descartado).
            texto = (receita.instructions or "").strip()
            receita.instructions = texto if (texto and receita.receita_encontrada) else None
        return receita
