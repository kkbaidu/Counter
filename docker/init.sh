#!/bin/bash
# Runs once, when the database volume is first created. Tables come from the migrations.
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U postgres -d counter -v ap="$PG_APP_PASSWORD" -v rp="$PG_REPLICATION_PASSWORD" -v sp="$PG_STORAGE_PASSWORD" <<'SQL'
-- the API: not an owner or superuser, so row-level security applies to it
CREATE ROLE counter_app LOGIN PASSWORD :'ap';
CREATE ROLE powersync_role WITH REPLICATION BYPASSRLS LOGIN PASSWORD :'rp';
CREATE ROLE powersync_storage WITH LOGIN PASSWORD :'sp';
CREATE DATABASE powersync_storage OWNER powersync_storage;
SQL
