#!/usr/bin/env bash
# Restaura um backup (.sql.gz) no banco do servidor. Uso:  bash deploy/restaurar.sh backups/carteira-AAAA-MM-DD_HHMM.sql.gz
# Também serve para levar os dados do seu computador: gere o arquivo com
#   docker exec carteira-mysql mysqldump -uroot -proot --single-transaction --no-tablespaces carteira | gzip > carteira.sql.gz
set -euo pipefail
cd "$(dirname "$0")/.."
ARQ=${1:?Informe o arquivo .sql.gz}
COMPOSE=(docker compose -f docker-compose.prod.yml --env-file .env.producao)
read -rp "Isso SUBSTITUI os dados atuais do servidor por $ARQ. Continuar? (digite sim) " R
[ "$R" = "sim" ] || { echo "Cancelado."; exit 1; }
"${COMPOSE[@]}" stop backend
gunzip -c "$ARQ" | "${COMPOSE[@]}" exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" carteira'
"${COMPOSE[@]}" start backend
echo "Restaurado. Se o backup não tinha usuários, crie um:"
echo "  ${COMPOSE[*]} exec backend node dist/cli/usuario.js <usuario>"
