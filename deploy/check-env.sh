#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${1:-$SCRIPT_DIR/.env.production}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing production environment file: $ENV_FILE" >&2
  echo "Copy deploy/.env.production.example to deploy/.env.production and fill it first." >&2
  exit 1
fi

if grep -q 'REPLACE_WITH_' "$ENV_FILE"; then
  echo "The production environment still contains placeholder values." >&2
  exit 1
fi

read_env() {
  local key="$1"
  sed -n "s/^${key}=//p" "$ENV_FILE" | head -n 1
}

required_secrets=(
  POSTGRES_ADMIN_PASSWORD
  LOCAL_DB_PASSWORD
  LOCAL_RABBITMQ_PASSWORD
  JWT_SECRET
  N8N_API_KEY
  N8N_WEBHOOK_SECRET
  N8N_ENCRYPTION_KEY
)

declare -A seen_secrets=()
for key in "${required_secrets[@]}"; do
  value="$(read_env "$key")"
  if [[ "${#value}" -lt 32 ]]; then
    echo "$key must contain at least 32 characters." >&2
    exit 1
  fi
  if [[ -n "${seen_secrets[$value]:-}" ]]; then
    echo "$key must not reuse the secret configured for ${seen_secrets[$value]}." >&2
    exit 1
  fi
  seen_secrets["$value"]="$key"
done

for key in API_DOMAIN N8N_WEBHOOK_DOMAIN N8N_HOST N8N_PROTOCOL N8N_EDITOR_BASE_URL N8N_SECURE_COOKIE FRONTEND_URL ACME_EMAIL BACKEND_INTERNAL_URL POSTGRES_ADMIN_USER LOCAL_DB_HOST LOCAL_DB_PORT LOCAL_DB_NAME LOCAL_DB_USER LOCAL_RABBITMQ_USER; do
  value="$(read_env "$key")"
  if [[ -z "$value" ]]; then
    echo "$key must be set in $ENV_FILE." >&2
    exit 1
  fi
done

if [[ "$(read_env NODE_ENV)" != "production" ]]; then
  echo "NODE_ENV must be production." >&2
  exit 1
fi
if [[ "$(read_env USE_LOCAL_DB)" != "true" || "$(read_env USE_LOCAL_AMQP)" != "true" || "$(read_env ALLOW_LOCAL_INFRA_IN_PRODUCTION)" != "true" ]]; then
  echo "Expected private Compose PostgreSQL + private Compose RabbitMQ." >&2
  exit 1
fi
if [[ -n "$(read_env DATABASE_URL)" ]]; then
  echo "DATABASE_URL must be empty when PostgreSQL runs in the private Compose network." >&2
  exit 1
fi
if [[ "$(read_env LOCAL_DB_HOST)" != "postgres" || "$(read_env LOCAL_DB_PORT)" != "5432" ]]; then
  echo "LOCAL_DB_HOST/LOCAL_DB_PORT must target the private PostgreSQL service." >&2
  exit 1
fi
if [[ "$(read_env LOCAL_DB_USER)" == "postgres" || "$(read_env LOCAL_DB_USER)" == "$(read_env POSTGRES_ADMIN_USER)" ]]; then
  echo "Use a non-admin PostgreSQL application role distinct from the bootstrap admin." >&2
  exit 1
fi
if [[ "$(read_env USE_CLOUD_AMQP)" != "false" || -n "$(read_env RABBITMQ_URL)" ]]; then
  echo "CloudAMQP settings must be empty/disabled when using private Compose RabbitMQ." >&2
  exit 1
fi
if [[ "$(read_env LOCAL_RABBITMQ_HOST)" != "rabbitmq" ]]; then
  echo "LOCAL_RABBITMQ_HOST must be rabbitmq." >&2
  exit 1
fi
if [[ "$(read_env LOCAL_RABBITMQ_USER)" == "guest" ]]; then
  echo "Do not use RabbitMQ's default guest account." >&2
  exit 1
fi

backend_internal_url="$(read_env BACKEND_INTERNAL_URL)"
if [[ "$backend_internal_url" != http://* && "$backend_internal_url" != https://* ]]; then
  echo "BACKEND_INTERNAL_URL must be an HTTP(S) origin reachable from the n8n container." >&2
  exit 1
fi

frontend_url="$(read_env FRONTEND_URL)"
if [[ "$frontend_url" != https://* ]]; then
  echo "FRONTEND_URL must be the HTTPS Vercel production origin." >&2
  exit 1
fi

api_domain="$(read_env API_DOMAIN)"
n8n_webhook_domain="$(read_env N8N_WEBHOOK_DOMAIN)"
n8n_host="$(read_env N8N_HOST)"
n8n_protocol="$(read_env N8N_PROTOCOL)"
editor_base_url="$(read_env N8N_EDITOR_BASE_URL)"
secure_cookie="$(read_env N8N_SECURE_COOKIE)"

if [[ "$api_domain" == "$n8n_webhook_domain" ]]; then
  echo "API_DOMAIN and N8N_WEBHOOK_DOMAIN must be different hostnames." >&2
  exit 1
fi
if [[ "$api_domain" == *example.com* || "$n8n_webhook_domain" == *example.com* ]]; then
  echo "Replace example.com hostnames with real DNS names." >&2
  exit 1
fi
if [[ "$n8n_host" != "localhost" || "$n8n_protocol" != "http" || "$editor_base_url" != "http://localhost:5678/" || "$secure_cookie" != "false" ]]; then
  echo "Keep the n8n editor on localhost over HTTP; access it through an SSH local-forward tunnel, not a public port." >&2
  exit 1
fi

chmod 600 "$ENV_FILE"
echo "Production environment checks passed. Secret values were not displayed."
