"""Configuração do worker: lê `.env.worker` (na raiz do repo) e o ambiente."""
import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import dotenv_values

ARQUIVO_ENV = Path(__file__).resolve().parent.parent / ".env.worker"


@dataclass
class Config:
    supabase_url: str
    service_role_key: str
    intervalo_s: int = 30
    max_tentativas: int = 3
    duracao_maxima_s: int = 900
    max_imagens: int = 8
    dir_trabalho: Path = Path.home() / ".cache" / "receitas-worker"
    caminho_modelo: Path | None = None  # .gguf do modelo local de extração (RECEITAS_MODELO_GGUF)


def carregar() -> Config:
    # O ambiente vence o arquivo.
    valores = {**dotenv_values(ARQUIVO_ENV), **os.environ}
    for nome in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"):
        if not valores.get(nome):
            raise RuntimeError(f"variável de ambiente ausente: {nome}")
    return Config(
        supabase_url=valores["SUPABASE_URL"],
        service_role_key=valores["SUPABASE_SERVICE_ROLE_KEY"],
        caminho_modelo=Path(valores["RECEITAS_MODELO_GGUF"]) if valores.get("RECEITAS_MODELO_GGUF") else None,
    )
