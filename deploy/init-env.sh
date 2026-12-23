#!/usr/bin/env bash
# Creates deploy/.env with fresh random secrets. Usage: ./init-env.sh <public IP or domain name>
# Refuses to overwrite an existing .env: losing its keys would break issued QR codes and saved POS tokens.
set -euo pipefail
cd "$(dirname "$0")"

if [ $# -ne 1 ]; then
  echo "Usage: ./init-env.sh <public IP of the server, e.g. 203.0.113.7>" >&2
  exit 1
fi
if [ -e .env ]; then
  echo "deploy/.env already exists — not touching it. Edit it with: nano deploy/.env" >&2
  exit 1
fi

target="$1"
if [[ "$target" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  domain="${target//./-}.sslip.io"
else
  domain="$target"
fi

random() { openssl rand -base64 "$1" | tr '+/' '-_' | tr -d '=\n'; }
one_line() { awk 'BEGIN { ORS = "\\n" } { print }' | sed 's/\\n$//'; }

private_pem="$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 2>/dev/null)"
public_pem="$(printf '%s\n' "$private_pem" | openssl pkey -pubout)"

jwt_private="\"$(printf '%s\n' "$private_pem" | one_line)\""
jwt_public="\"$(printf '%s\n' "$public_pem" | one_line)\""

value_for() {
  case "$1" in
    DOMAIN) printf '%s' "$domain" ;;
    POSTGRES_PASSWORD | MINIO_ROOT_PASSWORD) random 24 ;;
    QR_TOKEN_SECRET) random 32 ;;
    POS_TOKEN_ENCRYPTION_KEY) openssl rand -base64 32 | tr -d '\n' ;;
    JWT_PRIVATE_KEY) printf '%s' "$jwt_private" ;;
    JWT_PUBLIC_KEY) printf '%s' "$jwt_public" ;;
    *) return 1 ;;
  esac
}

umask 077
while IFS= read -r line || [ -n "$line" ]; do
  key="${line%%=*}"
  if [[ "$line" == *=* ]] && value="$(value_for "$key")"; then
    printf '%s=%s\n' "$key" "$value"
  else
    printf '%s\n' "$line"
  fi
done < .env.example > .env

echo "Created deploy/.env for https://${domain}"
echo "Next: paste POSTER_APPLICATION_SECRET with 'nano deploy/.env', then 'docker compose -f docker-compose.prod.yml up -d --build'."
