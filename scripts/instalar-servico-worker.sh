#!/usr/bin/env bash
# Escreve a unidade do systemd para o worker, com o caminho REAL deste repositório.
#
# Existe porque o modelo em worker/receitas-worker.service.example traz o marcador @REPO@ em vez
# de um caminho: o caminho tem espaços nesta máquina, e systemd exige aspas. Copiar o modelo à
# mão produz uma unidade que carrega e não roda.
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
MODELO="$RAIZ/worker/receitas-worker.service.example"
DESTINO="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/receitas-worker.service"
FORCAR="${1:-}"

[ -f "$MODELO" ] || { echo "nao achei o modelo em $MODELO" >&2; exit 1; }

# O peso e o .env.worker não são conferidos aqui de propósito: quem recusa por falta deles é o
# próprio worker, com mensagem em português e sem tocar na fila. Duplicar a checagem aqui só
# criaria uma segunda mensagem para manter.
novo="$(sed "s|@REPO@|$RAIZ|g" "$MODELO")"

if [ -f "$DESTINO" ] && [ "$FORCAR" != "--forcar" ]; then
  if [ "$novo" = "$(cat "$DESTINO")" ]; then
    echo "a unidade já está instalada e igual ao modelo: nada a fazer"
  else
    echo "já existe uma unidade DIFERENTE em:" >&2
    echo "  $DESTINO" >&2
    echo "rode de novo com --forcar para sobrescrever, ou veja a diferença com:" >&2
    echo "  diff <(sed \"s|@REPO@|\$PWD|g\" '$MODELO') '$DESTINO'" >&2
    exit 1
  fi
else
  mkdir -p "$(dirname "$DESTINO")"
  printf '%s\n' "$novo" > "$DESTINO"
  echo "unidade escrita em $DESTINO"
fi

systemctl --user daemon-reload
echo "caminho usado: $RAIZ"
systemctl --user show receitas-worker --property=LoadState --property=ActiveState
echo
echo "Para ligar: o botão em /importar, ou  systemctl --user start receitas-worker"
echo "O log:      journalctl --user -u receitas-worker -f"
