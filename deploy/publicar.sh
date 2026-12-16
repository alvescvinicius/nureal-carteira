#!/usr/bin/env bash
# Publica (ou atualiza) a Carteira B3 neste servidor. Rode na pasta do projeto:  bash deploy/publicar.sh
# Na primeira vez pergunta endereço, usuário, senha e token da brapi e cria o .env.producao.
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f docker-compose.prod.yml --env-file .env.producao)

valor() { grep -E "^$1=" .env.producao 2>/dev/null | tail -1 | cut -d= -f2- | sed -e "s/^'//" -e "s/'$//"; }
aleatorio() { openssl rand -hex "$1" 2>/dev/null || head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# 1) Docker
if ! command -v docker >/dev/null 2>&1; then
  echo "» Instalando o Docker (script oficial get.docker.com)..."
  curl -fsSL https://get.docker.com | sh
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "O plugin 'docker compose' não está disponível. Instale-o e rode de novo." >&2
  exit 1
fi

# 2) Configuração (.env.producao)
if [ ! -f .env.producao ]; then
  echo "» Primeira publicação: vou criar o .env.producao"
  read -rp "Endereço do site [carteira.nureal.com.br]: " DOMINIO
  DOMINIO=${DOMINIO:-carteira.nureal.com.br}
  read -rp "Usuário para entrar na aplicação [vinicius]: " ADMIN_USUARIO
  ADMIN_USUARIO=${ADMIN_USUARIO:-vinicius}
  while true; do
    read -rsp "Senha (mínimo 10 caracteres, sem aspas simples): " ADMIN_SENHA; echo
    read -rsp "Repita a senha: " CONF; echo
    if [ "$ADMIN_SENHA" != "$CONF" ]; then echo "As senhas não conferem."; continue; fi
    if [ ${#ADMIN_SENHA} -lt 10 ]; then echo "Muito curta."; continue; fi
    case "$ADMIN_SENHA" in *"'"*) echo "Sem aspas simples, por favor."; continue;; esac
    break
  done
  read -rp "Token da brapi (Enter para deixar em branco): " BRAPI_TOKEN
  umask 077
  cat > .env.producao <<CONF
DOMINIO=$DOMINIO
MYSQL_ROOT_PASSWORD=$(aleatorio 24)
DB_PASSWORD=$(aleatorio 24)
SESSAO_SEGREDO=$(aleatorio 48)
ADMIN_USUARIO=$ADMIN_USUARIO
ADMIN_SENHA='$ADMIN_SENHA'
BRAPI_TOKEN=$BRAPI_TOKEN
BRAPI_LOTE=1
PORTA_WEB=8088
BACKUP_DIAS=14
CONF
  chmod 600 .env.producao
  echo "  .env.producao criado (só o dono lê)."
fi
# Servidor com Traefik: TRAEFIK=true no .env.producao liga o site a ele
if [ "$(valor TRAEFIK)" = true ]; then
  COMPOSE=(docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env.producao)
fi
DOMINIO=$(valor DOMINIO)
PORTA_WEB=$(valor PORTA_WEB); PORTA_WEB=${PORTA_WEB:-8088}
mkdir -p backups

# 3) HTTPS: se as portas 80/443 estão livres, o Caddy atende e tira o certificado sozinho.
#    Se já há nginx/apache nelas (outros sites), a aplicação fica em 127.0.0.1:$PORTA_WEB e o seu proxy encaminha.
PERFIL=()
CADDY_RODANDO=$("${COMPOSE[@]}" --profile https ps -q caddy 2>/dev/null || true)
if [ -n "$CADDY_RODANDO" ] || ! (ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq '[:.](80|443)$'); then
  PERFIL=(--profile https)
  MODO=caddy
else
  MODO=proxy
fi

# 4) Sobe (ou atualiza) tudo
echo "» Construindo e subindo os containers (a primeira vez leva alguns minutos)..."
"${COMPOSE[@]}" "${PERFIL[@]}" up -d --build --remove-orphans

echo -n "» Esperando a API responder"
for _ in $(seq 1 90); do
  if curl -fsS "http://127.0.0.1:$PORTA_WEB/api/health" >/dev/null 2>&1; then echo " ok"; OK=1; break; fi
  echo -n "."; sleep 2
done
if [ -z "${OK:-}" ]; then
  echo; echo "A API não respondeu. Veja os logs:  ${COMPOSE[*]} logs --tail=80 backend" >&2
  exit 1
fi

# 5) A senha inicial já criou o usuário: tira do arquivo
if [ -n "$(valor ADMIN_SENHA)" ]; then
  sed -i "s/^ADMIN_SENHA=.*/ADMIN_SENHA=/" .env.producao
  echo "» Usuário criado; a senha foi apagada do .env.producao."
fi

echo
if [ "$MODO" = caddy ]; then
  echo "✔ Publicado: https://$DOMINIO"
  echo "  (o certificado HTTPS sai na primeira visita, se o DNS de $DOMINIO já aponta para este servidor)"
elif [ "$(valor TRAEFIK)" = true ]; then
  echo "✔ Publicado pelo Traefik: https://$DOMINIO$(valor CAMINHO)/"
else
  echo "✔ Aplicação no ar em 127.0.0.1:$PORTA_WEB."
  echo "  As portas 80/443 já são usadas por outro servidor web. Configure o proxy com deploy/nginx-servidor.conf.exemplo"
  echo "  e tire o certificado:  sudo certbot --nginx -d $DOMINIO"
fi
echo "  Criar/alterar usuário:  ${COMPOSE[*]} exec backend node dist/cli/usuario.js <usuario>"
echo "  Logs:                   ${COMPOSE[*]} logs -f backend"
echo "  Backups diários em:     $(pwd)/backups"
