#!/usr/bin/env bash
set -Eeuo pipefail

: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${POSTGRES_DB:?POSTGRES_DB is required}"
: "${LOCAL_DB_USER:?LOCAL_DB_USER is required}"
: "${LOCAL_DB_PASSWORD:?LOCAL_DB_PASSWORD is required}"

psql --no-psqlrc --set=app_user="$LOCAL_DB_USER" --set=app_password="$LOCAL_DB_PASSWORD" --set=db_name="$POSTGRES_DB" --dbname="$POSTGRES_DB" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'app_user', :'app_password') \gexec
GRANT CONNECT, TEMPORARY ON DATABASE :"db_name" TO :"app_user";
GRANT USAGE, CREATE ON SCHEMA public TO :"app_user";
SQL
