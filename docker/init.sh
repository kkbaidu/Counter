#!/bin/bash
# Runs once, when the database volume is first created.
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U postgres -d counter -v rp="$PG_REPLICATION_PASSWORD" -v sp="$PG_STORAGE_PASSWORD" <<'SQL'
CREATE ROLE powersync_role WITH REPLICATION BYPASSRLS LOGIN PASSWORD :'rp';
CREATE ROLE powersync_storage WITH LOGIN PASSWORD :'sp';
CREATE DATABASE powersync_storage OWNER powersync_storage;
SQL
for f in /migrations/*.sql; do psql -v ON_ERROR_STOP=1 -U postgres -d counter -f "$f"; done
