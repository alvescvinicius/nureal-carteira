# Publicar a Carteira B3 em carteira.nureal.com.br

Tudo roda em Docker no seu VPS:

```
internet ──HTTPS──► Caddy (certificado automático) ──► site (nginx) ──/api──► backend (Node) ──► MySQL
                                                                           └─ backup diário ──► ./backups
```

- **Login obrigatório**: usuário e senha (senha com hash scrypt, sessão em cookie seguro de 30 dias, bloqueio após 8 tentativas erradas em 15 min).
- **Celular**: o site é responsivo e pode ser instalado na tela inicial como um app.
- **Estratégias** dos cenários rodam sozinhas a cada pregão fechado (o servidor fica ligado o tempo todo).
- **Backup** do banco todo dia, guardando 14 dias.

## 1. Antes de começar (uma vez)

1. **DNS**: no painel do domínio nureal.com.br, crie um registro **A** com nome `carteira` apontando para o **IP do VPS**.
   Confira com `ping carteira.nureal.com.br` (deve responder o IP do servidor; pode levar alguns minutos).
2. **Firewall do provedor**: libere as portas **22** (SSH), **80** e **443**.
3. No seu computador: `ssh` e `rsync` instalados (Linux já tem).
4. Tenha à mão o **token da brapi** (o mesmo do `backend/.env`).

## 2. Publicar

Na pasta do projeto, no seu computador:

```bash
bash deploy/enviar.sh root@IP-DO-SERVIDOR
```

(se você entra com outro usuário que tem `sudo`, use `usuario@IP`.)

O script envia o código para `/opt/carteira` no servidor (sem `node_modules`, sem `.env` e **sem os seus extratos .xlsx**) e roda o `deploy/publicar.sh`, que:

1. instala o Docker se ainda não houver;
2. na primeira vez, pergunta **endereço** (`carteira.nureal.com.br`), **usuário**, **senha** (mín. 10 caracteres) e **token da brapi**, e gera senhas aleatórias para o banco e o segredo da sessão no arquivo `/opt/carteira/.env.producao` (só o dono lê);
3. constrói e sobe tudo; o primeiro build leva alguns minutos;
4. cria o seu usuário e **apaga a senha do arquivo**.

No fim aparece **`✔ Publicado: https://carteira.nureal.com.br`**. Abra e entre com o usuário e a senha.

> **O servidor já tem nginx/apache nas portas 80/443** (por exemplo, servindo o site nureal.com.br)? O script percebe e deixa a
> aplicação em `127.0.0.1:8088`. Aí configure o seu nginx com `deploy/nginx-servidor.conf.exemplo` e tire o certificado com
> `sudo certbot --nginx -d carteira.nureal.com.br`.

### Servidor com Traefik (como está hoje: https://nureal.com.br/carteira/)

No `.env.producao` do servidor: `TRAEFIK=true`, `DOMINIO=nureal.com.br` e `CAMINHO=/carteira`. O `publicar.sh` usa então o
`docker-compose.traefik.yml`, que liga só o site da Carteira à rede do Traefik. Não precisa de registro DNS novo.

### Sem rsync (via Git)

```bash
ssh root@IP-DO-SERVIDOR
git clone <url-do-seu-repositorio> /opt/carteira && cd /opt/carteira
bash deploy/publicar.sh
```

## 3. No celular

- **iPhone (Safari)**: abra o endereço → botão Compartilhar → **Adicionar à Tela de Início**.
- **Android (Chrome)**: abra o endereço → menu ⋮ → **Instalar app** (ou "Adicionar à tela inicial").

Abre em tela cheia, com ícone próprio. O login dura 30 dias por aparelho.

## 4. Atualizar para uma versão nova

Rode de novo, do seu computador: `bash deploy/enviar.sh root@IP-DO-SERVIDOR`. Os dados, o `.env.producao` e os backups ficam;
o banco recebe as migrações novas sozinho.

## 5. Usuários e senha

- Trocar a própria senha: menu → seu usuário → **Minha conta** (encerra as sessões nos outros aparelhos).
- Criar outro usuário ou redefinir uma senha esquecida (no servidor):

```bash
cd /opt/carteira
docker compose -f docker-compose.prod.yml --env-file .env.producao exec backend node dist/cli/usuario.js NOME
```

## 6. Backups

- Ficam em `/opt/carteira/backups/carteira-AAAA-MM-DD_HHMM.sql.gz`, um por dia, por 14 dias (`BACKUP_DIAS` no `.env.producao`).
- Copie de vez em quando para fora do servidor:
  `scp root@IP-DO-SERVIDOR:/opt/carteira/backups/*.sql.gz ~/backups-carteira/`
- Restaurar: `bash deploy/restaurar.sh backups/carteira-AAAA-MM-DD_HHMM.sql.gz`

## 7. Levar os dados do seu computador (opcional)

Em vez de reimportar os extratos, dá para copiar o banco local:

```bash
# no seu computador (MySQL do docker-compose de desenvolvimento)
docker exec carteira-mysql mysqldump -uroot -proot --single-transaction --no-tablespaces carteira | gzip > carteira.sql.gz
scp carteira.sql.gz root@IP-DO-SERVIDOR:/opt/carteira/
# no servidor
cd /opt/carteira && bash deploy/restaurar.sh carteira.sql.gz
```

Depois disso, crie o usuário de novo (comando da seção 5): o banco local não tem usuários.

## 8. Problemas comuns

| Sintoma | O que fazer |
|---|---|
| O certificado HTTPS não sai | O DNS de `carteira` ainda não aponta para o servidor, ou as portas 80/443 estão fechadas no firewall do provedor. Logs: `docker compose -f docker-compose.prod.yml --env-file .env.producao logs caddy` |
| Entro e volta para o login | Está acessando por `http://` ou pelo IP: o cookie da sessão só vale em **https://carteira.nureal.com.br**. |
| "Muitas tentativas erradas" | Espere 15 minutos (ou reinicie o backend: `... restart backend`). |
| Cotações não atualizam | Confira `BRAPI_TOKEN` no `.env.producao` e rode `bash deploy/publicar.sh` de novo. |
| Ver o que está acontecendo | `docker compose -f docker-compose.prod.yml --env-file .env.producao logs -f backend` |

## Segurança (o que já está feito e o que vale fazer)

Feito: login com hash scrypt; cookie `HttpOnly`/`Secure`/`SameSite=Lax`; trocar a senha derruba as outras sessões; limite de tentativas
por IP real; banco **sem porta exposta** na internet; o site só aceita conexões da própria máquina (quem atende é o Caddy/nginx com HTTPS);
cabeçalhos de segurança (HSTS, `X-Frame-Options`, `nosniff`); segredos só no `.env.producao` (fora do Git).

Recomendado no VPS: `ufw allow 22,80,443/tcp && ufw enable`; atualizações automáticas (`apt install unattended-upgrades`);
entrar no SSH com chave em vez de senha.

## Publicar pelo GitHub (automático a cada merge no main)

O workflow `.github/workflows/publicar.yml` roda os testes e, se passarem, envia o projeto ao servidor e roda
`deploy/publicar.sh` (o mesmo que `deploy/enviar.sh` faz do seu computador). Também dá para rodar à mão em
Actions › "Publicar no servidor" › Run workflow. Configuração, uma vez só:

1. No seu computador, crie uma chave só para o deploy:
   `ssh-keygen -t ed25519 -N '' -C deploy-github -f ~/.ssh/deploy_carteira`
2. Autorize-a no servidor: `ssh-copy-id -i ~/.ssh/deploy_carteira.pub root@77.37.68.46`
3. No GitHub, em Settings › Secrets and variables › Actions › New repository secret, crie:
   - `DEPLOY_SSH_KEY`: o conteúdo de `~/.ssh/deploy_carteira` (a chave **privada**, inteira);
   - `DEPLOY_HOST`: `root@77.37.68.46`;
   - (opcional) `DEPLOY_KNOWN_HOSTS`: a saída de `ssh-keyscan 77.37.68.46`.

O `.env.producao` do servidor nunca é enviado nem alterado. Para trocar ou revogar o acesso, apague a linha da chave
em `~/.ssh/authorized_keys` no servidor.
