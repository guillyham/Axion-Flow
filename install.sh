#!/usr/bin/env bash
# Axion Flow on a Linux server, in one command, from a fresh clone (docs/self-hosting.md,
# "Install with one command"). The server needs Docker Engine with the compose plugin, nothing
# else. It asks nothing: it checks the server, writes .env with fresh secrets, starts PostgreSQL
# (docker-compose.bundled-postgres.yml), the app and Caddy for HTTPS (docker-compose.caddy.yml),
# waits until the API answers, and creates the company with its first administrator,
# admin / admin (apps/api/src/initial-admin.ts), which only manages users and is deleted once the
# company has an administrator of its own.
#
#   ./install.sh                  install, or offer to upgrade when .env exists
#   ./install.sh upgrade          backup, git pull, rebuild, migrate
#   ./install.sh backup           the nightly encrypted backup, now
#   ./install.sh --help           every option
#
# Messages are in Portuguese, like the app. It never overwrites .env and never installs Docker.
set -euo pipefail

APP_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
readonly APP_DIR
readonly ENV_FILE="$APP_DIR/.env"
readonly MEMINFO=${AXION_FLOW_MEMINFO:-/proc/meminfo}
# A 4 GB server reports a little less than 4 GB to Linux.
readonly MIN_MEMORY_KB=$((3400 * 1024))
readonly MIN_DISK_KB=$((10 * 1024 * 1024))
readonly MIN_COMPOSE_VERSION=2.20
readonly BACKUP_SCRIPT=/usr/local/sbin/axion-flow-backup
readonly BACKUP_CRON=/etc/cron.d/axion-flow-backup
readonly BACKUP_RECIPIENTS=/etc/axion-flow/backup-recipient.txt
readonly BACKUP_FOLDER=/var/backups/axion-flow
readonly API_WAIT_SECONDS=${AXION_FLOW_API_WAIT_SECONDS:-300}

command_name=install
domain=''
address=''
own_proxy_url=''
company='Minha empresa'
with_secrets_key=true
backup_recipient=''
skip_backup=false
assume_yes=false
initial_admin_created=false
step_number=0
step_total=0

say() { printf '%s\n' "$*"; }
fail() {
  printf 'Erro: %s\n' "$*" >&2
  exit 1
}

# Prints the next numbered step, so whoever runs it sees how far along it is: [3/6] ...
step() {
  step_number=$((step_number + 1))
  say ''
  if [ -t 1 ]; then
    printf '\033[1m[%s/%s] %s\033[0m\n' "$step_number" "$step_total" "$1"
  else
    say "[$step_number/$step_total] $1"
  fi
}

usage() {
  cat <<'USAGE'
Uso: ./install.sh [install|upgrade|backup] [opções]

  install (padrão)  Instala o Axion Flow neste servidor: PostgreSQL, a aplicação e HTTPS.
  upgrade           Faz o backup, atualiza o código (git pull), reconstrói e migra.
  backup            Roda o backup noturno criptografado agora.

Opções da instalação (nenhuma é obrigatória):
  --domain NOME             HTTPS com certificado Let's Encrypt para este domínio (ele precisa
                            apontar para este servidor, com as portas 80 e 443 abertas).
  --address IP              Sem domínio: o endereço deste servidor (padrão: o detectado). O HTTPS
                            usa um certificado da própria instalação; o navegador avisa uma vez.
  --own-proxy URL           Sem Caddy: seu proxy HTTPS atende este endereço https:// e repassa
                            para 127.0.0.1:8080.
  --company NOME            Nome da empresa (padrão: "Minha empresa"; muda depois no sistema).
  --no-secrets-key          Sem RR_SECRETS_KEY: sem e-mail, credenciais de API/bots e webhooks
                            (dá para incluir depois).
  --backup-recipient AGE    Instala o backup noturno criptografado para esta chave pública age
                            (age1...). A chave privada fica fora do servidor.
Opções da atualização:
  --skip-backup             Atualiza sem fazer o backup antes.
  --yes                     Responde sim às perguntas (para rodar sem terminal).
  -h, --help                Esta ajuda.
USAGE
}

parse_arguments() {
  if [ $# -gt 0 ]; then
    case "$1" in
      install | upgrade | backup)
        command_name=$1
        shift
        ;;
    esac
  fi
  while [ $# -gt 0 ]; do
    case "$1" in
      --domain) domain=${2:?--domain precisa de um nome}; shift 2 ;;
      --address) address=${2:?--address precisa de um IP}; shift 2 ;;
      --own-proxy) own_proxy_url=${2:?--own-proxy precisa de um endereço https://}; shift 2 ;;
      --company) company=${2:?--company precisa de um nome}; shift 2 ;;
      --no-secrets-key) with_secrets_key=false; shift ;;
      --backup-recipient) backup_recipient=${2:?--backup-recipient precisa da chave age1...}; shift 2 ;;
      --skip-backup) skip_backup=true; shift ;;
      --yes | -y) assume_yes=true; shift ;;
      -h | --help) usage; exit 0 ;;
      *) usage >&2; fail "opção desconhecida: $1" ;;
    esac
  done
  if [ -n "$domain" ] && [ -n "$own_proxy_url" ]; then
    fail 'use --domain ou --own-proxy, não os dois'
  fi
  if [ -n "$domain" ] && ! [[ $domain =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]]; then
    fail "--domain não parece um nome de domínio: $domain"
  fi
  if [ -n "$own_proxy_url" ] && ! [[ $own_proxy_url =~ ^https://[^/[:space:]]+/?$ ]]; then
    fail '--own-proxy precisa de um endereço https:// (os cookies de login só andam em HTTPS)'
  fi
  if [ -n "$address" ] && ! [[ $address =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
    fail "--address precisa de um IPv4, como 192.168.1.10: $address"
  fi
  if [ -n "$backup_recipient" ] && ! [[ $backup_recipient =~ ^age1[a-z0-9]{50,}$ ]]; then
    fail '--backup-recipient precisa de uma chave pública age (age1...)'
  fi
}

# Answers yes when --yes was given; asks on a terminal; otherwise answers no.
confirm() {
  local question=$1 answer
  if [ "$assume_yes" = true ]; then return 0; fi
  if [ ! -t 0 ]; then return 1; fi
  read -r -p "$question [S/n] " answer
  case "$answer" in '' | [sSyY]*) return 0 ;; *) return 1 ;; esac
}

compose() {
  docker compose --project-directory "$APP_DIR" "$@"
}

# --- Checks -------------------------------------------------------------------------------------

check_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    fail 'o Docker não está instalado. Instale o Docker Engine com o plugin compose
  (https://docs.docker.com/engine/install/, ou: curl -fsSL https://get.docker.com | sudo sh)
  e rode ./install.sh de novo. Este instalador nunca instala o Docker sozinho.'
  fi
  if ! docker info >/dev/null 2>&1; then
    # shellcheck disable=SC2016 # "$USER" is for the operator to type, as written.
    fail 'o Docker está instalado, mas não responde a este usuário. Rode com sudo, ou adicione o
  usuário ao grupo docker (sudo usermod -aG docker "$USER") e entre de novo.'
  fi
  local version
  if ! version=$(docker compose version --short 2>/dev/null); then
    fail 'falta o plugin compose do Docker (sudo apt install docker-compose-plugin).'
  fi
  version=${version#v}
  if ! version_at_least "$version" "$MIN_COMPOSE_VERSION"; then
    fail "o Docker Compose $version é antigo; é preciso $MIN_COMPOSE_VERSION ou mais novo."
  fi
}

# Whether version $1 (like 2.29.1) is at least $2 (like 2.20).
version_at_least() {
  local IFS=.
  local -a found wanted
  read -r -a found <<<"$1"
  read -r -a wanted <<<"$2"
  local index
  for index in 0 1 2; do
    local have=${found[index]:-0} need=${wanted[index]:-0}
    have=${have%%[!0-9]*}
    need=${need%%[!0-9]*}
    if ((10#${have:-0} > 10#${need:-0})); then return 0; fi
    if ((10#${have:-0} < 10#${need:-0})); then return 1; fi
  done
  return 0
}

check_resources() {
  local memory_kb
  memory_kb=$(awk '/^MemTotal:/ { print $2 }' "$MEMINFO" 2>/dev/null || true)
  if [ -z "$memory_kb" ]; then
    fail "não consegui ler a memória do servidor ($MEMINFO). Este instalador é para Linux."
  fi
  if [ "$memory_kb" -lt "$MIN_MEMORY_KB" ]; then
    fail "este servidor tem $((memory_kb / 1024)) MB de memória; o Axion Flow precisa de 4 GB."
  fi
  local docker_root free_kb
  docker_root=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)
  [ -d "$docker_root" ] || docker_root=/
  free_kb=$(df -Pk "$docker_root" | awk 'NR == 2 { print $4 }')
  if [ "$free_kb" -lt "$MIN_DISK_KB" ]; then
    fail "há $((free_kb / 1024 / 1024)) GB livres em $docker_root; são precisos pelo menos 10 GB."
  fi
}

# --- .env ---------------------------------------------------------------------------------------

# 32 random bytes as 64 hex characters, from the kernel's generator.
random_hex() {
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
}

detect_address() {
  local detected=''
  if command -v ip >/dev/null 2>&1; then
    detected=$(ip -4 route get 1.1.1.1 2>/dev/null |
      awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }')
  fi
  if [ -z "$detected" ] && command -v hostname >/dev/null 2>&1; then
    detected=$(hostname -I 2>/dev/null | awk '{ print $1 }')
  fi
  printf '%s' "$detected"
}

# Writes .env once: never over an existing one (noclobber), readable by its owner only.
write_env() {
  local public_url compose_files site_address='' caddy_config=''
  compose_files='docker-compose.yml:docker-compose.bundled-postgres.yml'
  if [ -n "$own_proxy_url" ]; then
    public_url=${own_proxy_url%/}
  elif [ -n "$domain" ]; then
    public_url="https://$domain"
    site_address=$domain
    caddy_config=Caddyfile
  else
    [ -n "$address" ] || address=$(detect_address)
    [ -n "$address" ] || fail 'não consegui descobrir o IP deste servidor; diga qual com --address.'
    public_url="https://$address"
    site_address=$address
    caddy_config=Caddyfile.internal-tls
  fi
  if [ -n "$site_address" ]; then
    compose_files="$compose_files:docker-compose.caddy.yml"
  fi

  local admin_password migrator_password app_password
  admin_password=$(random_hex)
  migrator_password=$(random_hex)
  app_password=$(random_hex)

  (
    umask 077
    set -o noclobber
    {
      say "# Axion Flow, written by install.sh on $(date +%F). Keep a copy in the company's password"
      say '# manager, apart from the backups. Never commit it.'
      say "COMPOSE_FILE=$compose_files"
      say ''
      say '# The database (docker-compose.bundled-postgres.yml): its first start creates the roles.'
      say "RR_DB_ADMIN_PASSWORD=$admin_password"
      say "RR_DB_MIGRATOR_PASSWORD=$migrator_password"
      say "RR_DB_APP_PASSWORD=$app_password"
      say "DATABASE_URL=postgresql://rr:${app_password}@db:5432/rr"
      say "MIGRATOR_DATABASE_URL=postgresql://rr_migrator:${migrator_password}@db:5432/rr"
      say ''
      if [ "$with_secrets_key" = true ]; then
        say '# Encrypts the SMTP password, bot and API credentials and webhook secrets. To change it'
        say '# later, keep the old one in RR_SECRETS_KEY_PREVIOUS (docs/deployment.md).'
        say "RR_SECRETS_KEY=$(random_hex)"
      fi
      say ''
      say "PUBLIC_URL=$public_url"
      if [ -n "$site_address" ]; then
        say "RR_SITE_ADDRESS=$site_address"
        say "RR_CADDY_CONFIG=$caddy_config"
      fi
      say 'COMPANY_TIMEZONE=America/Sao_Paulo'
      say 'WEB_PORT=8080'
      say 'WEB_BIND_ADDRESS=127.0.0.1'
    } >"$ENV_FILE"
  ) || fail "não consegui criar $ENV_FILE (ele já existe?). Nada foi alterado."
  chmod 600 "$ENV_FILE"
}

env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1
}

# --- Start and wait -----------------------------------------------------------------------------

explain_start_failure() {
  say '' >&2
  say 'O Axion Flow não subiu. O estado de cada parte:' >&2
  compose ps --all >&2 || true
  cat >&2 <<'HELP'

Para ver o motivo, veja os registros da parte que falhou:
  docker compose logs db          o banco de dados (primeira inicialização, senhas)
  docker compose logs migrate     a atualização do banco (versão, conexão)
  docker compose logs db-grants   as permissões do usuário da aplicação
  docker compose logs api         a API
  docker compose logs caddy       o HTTPS (domínio, portas 80 e 443)
Depois de corrigir, rode ./install.sh de novo: ele continua de onde parou.
HELP
  exit 1
}

# Pulls the ready-made images (database, Caddy) and builds Axion Flow's own, with Docker's own
# progress bars. Pulling only what is not built here keeps "pull access denied for rr-api" away.
# One image at a time: a single `compose build` builds them all at once, and on a 4 GB server
# bundling the web app beside two package installs ran it out of memory (2026-12-07). migrate
# builds rr-api, the image the api service runs.
build_images() {
  step 'Baixando e construindo as imagens (na primeira vez leva alguns minutos)'
  compose pull --ignore-buildable || explain_start_failure
  local service
  for service in migrate worker web; do
    compose build "$service" || explain_start_failure
  done
}

start_and_wait() {
  step 'Iniciando o banco, a atualização do banco e a API'
  compose up -d --remove-orphans || explain_start_failure
  local waited=0 health on_terminal=false
  [ -t 1 ] && on_terminal=true
  while [ "$waited" -lt "$API_WAIT_SECONDS" ]; do
    health=$(compose ps --format '{{.Health}}' api 2>/dev/null || true)
    if [ "$health" = healthy ]; then
      [ "$on_terminal" = true ] && printf '\r\033[K'
      say "API respondendo (${waited}s)."
      return 0
    fi
    if [ "$on_terminal" = true ]; then
      printf '\r\033[KEsperando a API responder... %ss de até %ss' "$waited" "$API_WAIT_SECONDS"
    elif [ $((waited % 30)) -eq 0 ]; then
      say "Esperando a API responder... ${waited}s de até ${API_WAIT_SECONDS}s"
    fi
    sleep 5
    waited=$((waited + 5))
  done
  [ "$on_terminal" = true ] && say ''
  say "A API não ficou saudável em $API_WAIT_SECONDS segundos." >&2
  explain_start_failure
}

# Creates the company and admin / admin in an empty database; a no-op once a company exists.
create_initial_admin() {
  step 'Criando a empresa e o administrador inicial'
  local output
  output=$(compose exec -T api node --import tsx src/initial-admin.ts --company "$company") || {
    say "$output" >&2
    fail 'não consegui criar o administrador inicial (docker compose logs api).'
  }
  case "$output" in
    Created*)
      initial_admin_created=true
      say 'Criado: usuário admin.'
      ;;
    *)
      initial_admin_created=false
      say 'Já existe uma empresa: nenhum usuário foi criado.'
      ;;
  esac
}

# --- Backups ------------------------------------------------------------------------------------

as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

install_backup() {
  step 'Instalando o backup noturno'
  if ! command -v age >/dev/null 2>&1; then
    say 'Aviso: o backup noturno precisa do age (sudo apt install age). Instale e rode:' >&2
    say "  ./install.sh upgrade --skip-backup --backup-recipient $backup_recipient" >&2
    return 0
  fi
  as_root install -d -m 700 /etc/axion-flow "$BACKUP_FOLDER"
  printf '%s\n' "$backup_recipient" | as_root tee "$BACKUP_RECIPIENTS" >/dev/null
  as_root install -m 700 -o root -g root "$APP_DIR/deploy/backup.sh" "$BACKUP_SCRIPT"
  printf 'AXION_FLOW_DIR=%s\n30 2 * * * root %s >>/var/log/axion-flow-backup.log 2>&1\n' \
    "$APP_DIR" "$BACKUP_SCRIPT" | as_root tee "$BACKUP_CRON" >/dev/null
  say "Backup noturno instalado (2h30, em $BACKUP_FOLDER, criptografado)."
  say 'A chave privada age NÃO fica neste servidor: guarde-a no gerenciador de senhas da'
  say 'empresa, separada do .env. Sem ela nenhum backup pode ser restaurado.'
}

# After an update, the installed copy follows deploy/backup.sh.
refresh_backup_script() {
  if [ -f "$BACKUP_SCRIPT" ] && ! as_root cmp -s "$APP_DIR/deploy/backup.sh" "$BACKUP_SCRIPT"; then
    as_root install -m 700 -o root -g root "$APP_DIR/deploy/backup.sh" "$BACKUP_SCRIPT"
    say 'Script de backup atualizado.'
  fi
}

run_backup() {
  [ -f "$BACKUP_SCRIPT" ] || fail "o backup noturno não está instalado ($BACKUP_SCRIPT).
  Instale com: ./install.sh upgrade --skip-backup --backup-recipient age1..."
  say 'Fazendo o backup...'
  as_root "$BACKUP_SCRIPT"
}

# --- Summary ------------------------------------------------------------------------------------

print_summary() {
  local public_url
  public_url=$(env_value PUBLIC_URL)
  say ''
  say '============================================================'
  say 'Sistema está pronto para o uso.'
  say ''
  if [ "$initial_admin_created" = true ]; then
    say 'Usuário para primeiro acesso: admin'
    say 'Senha: admin'
    say 'Obs.! Importante deletar esse usuário, via interface ou banco: ele só cadastra'
    say 'usuários. Crie o seu próprio administrador e exclua o admin em Usuários (botão'
    say 'Excluir). Até lá o sistema mostra um "!" no topo.'
    say ''
  fi
  say "Link de acesso: $public_url"
  if [ "$(env_value RR_CADDY_CONFIG)" = Caddyfile.internal-tls ]; then
    say '(Sem domínio: o navegador vai avisar que o certificado não é confiável; ele é desta'
    say ' instalação. Aceite uma vez, ou instale com --domain para um certificado válido.)'
  fi
  if [ -z "$(env_value RR_SITE_ADDRESS)" ]; then
    say '(Seu proxy HTTPS deve repassar este endereço para 127.0.0.1:8080.)'
  fi
  say '============================================================'
  say ''
  say "Configuração e segredos: $ENV_FILE (guarde uma cópia no gerenciador de senhas)."
  say 'Atualizar:  ./install.sh upgrade'
  if [ -f "$BACKUP_SCRIPT" ]; then
    say "Backup:     ./install.sh backup   (todas as noites às 2h30, em $BACKUP_FOLDER)"
  else
    say 'Backup:     ./install.sh upgrade --skip-backup --backup-recipient age1...  (instala o noturno)'
  fi
  say 'Restaurar:  docs/self-hosting.md, seção "Restore"'
}

# --- Commands -----------------------------------------------------------------------------------

install_command() {
  if [ -f "$ENV_FILE" ]; then
    say "O Axion Flow já está instalado aqui ($ENV_FILE existe)."
    if confirm 'Atualizar agora (backup, git pull, reconstruir)?'; then
      upgrade_command
      return
    fi
    fail 'nada foi alterado. Para atualizar: ./install.sh upgrade'
  fi
  step_total=5
  [ -n "$backup_recipient" ] && step_total=6
  step 'Verificando o servidor (Docker, memória, disco)'
  check_docker
  check_resources
  step 'Criando a configuração com senhas novas'
  write_env
  say "Configuração criada em $ENV_FILE."
  build_images
  start_and_wait
  create_initial_admin
  if [ -n "$backup_recipient" ]; then install_backup; fi
  print_summary
}

upgrade_command() {
  [ -f "$ENV_FILE" ] || fail 'o Axion Flow não está instalado aqui (falta .env). Rode ./install.sh'
  step_total=6
  [ -n "$backup_recipient" ] && step_total=7
  step 'Verificando o Docker'
  check_docker
  step 'Backup antes de atualizar'
  if [ "$skip_backup" = true ]; then
    say 'Sem backup (--skip-backup).'
  elif [ -f "$BACKUP_SCRIPT" ]; then
    run_backup
  elif ! confirm 'Não há backup noturno instalado. Atualizar mesmo assim, sem backup?'; then
    fail 'nada foi alterado. Instale o backup (--backup-recipient) ou use --skip-backup.'
  fi
  step 'Atualizando o código'
  if [ -d "$APP_DIR/.git" ]; then
    git -C "$APP_DIR" pull --ff-only
  else
    say 'Esta pasta não é um clone git: usando os arquivos como estão.'
  fi
  build_images
  start_and_wait
  create_initial_admin
  if [ -n "$backup_recipient" ]; then
    install_backup
  else
    refresh_backup_script
  fi
  print_summary
}

main() {
  parse_arguments "$@"
  case "$command_name" in
    install) install_command ;;
    upgrade) upgrade_command ;;
    backup) run_backup ;;
  esac
}

main "$@"
