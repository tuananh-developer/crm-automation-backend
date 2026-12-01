#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPOSITORY_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
BACKEND_ENV_FILE="${REPOSITORY_ROOT}/.env"
N8N_ENV_FILE="${REPOSITORY_ROOT}/.env.n8n"

for env_file in "${BACKEND_ENV_FILE}" "${N8N_ENV_FILE}"; do
  if [[ ! -f "${env_file}" ]]; then
    printf 'Missing environment file: %s\n' "${env_file}" >&2
    printf 'Create .env and .env.n8n from their respective .example files first.\n' >&2
    exit 1
  fi
done

exec docker compose \
  --project-directory "${REPOSITORY_ROOT}" \
  --env-file "${BACKEND_ENV_FILE}" \
  --env-file "${N8N_ENV_FILE}" \
  "$@"
