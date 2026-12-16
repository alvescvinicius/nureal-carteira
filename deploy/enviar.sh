#!/usr/bin/env bash
# Envia o projeto do seu computador para o servidor e publica.
#   Uso:  bash deploy/enviar.sh usuario@IP-ou-host-do-servidor [pasta no servidor]
#   Ex.:  bash deploy/enviar.sh root@203.0.113.10
# Precisa de rsync e acesso SSH. Não envia node_modules, builds, .env, backups nem os extratos .xlsx/.csv da raiz.
set -euo pipefail
cd "$(dirname "$0")/.."
DESTINO=${1:?Informe usuario@servidor}
PASTA=${2:-/opt/carteira}

ssh "$DESTINO" "sudo mkdir -p '$PASTA' && sudo chown \"\$(id -u):\$(id -g)\" '$PASTA'"
rsync -az --no-owner --no-group --chmod=D755,F644 --delete \
  --exclude node_modules --exclude dist --exclude .angular --exclude .git \
  --exclude '.env' --exclude '.env.producao' --exclude backups --exclude '*.log' \
  --exclude '/*.xlsx' --exclude '/*.csv' \
  ./ "$DESTINO:$PASTA/"
ssh -t "$DESTINO" "cd '$PASTA' && bash deploy/publicar.sh"
