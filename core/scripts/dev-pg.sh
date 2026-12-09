#!/usr/bin/env bash
# Throwaway PostgreSQL 16 for tests and local development (plan §8, §15; decision D15).
#
#   eval "$(scripts/dev-pg.sh start)"   # exports DEV_PG_DIR and DATABASE_URL
#   scripts/dev-pg.sh stop [dir]        # stops it and deletes its folder (default: $DEV_PG_DIR)
#   scripts/dev-pg.sh run -- <cmd...>   # start, run <cmd> with DATABASE_URL set, stop
#   scripts/dev-pg.sh status [dir]
#
# The server listens on a unix socket only, inside a private (0700) temporary folder; there is
# no TCP listener. As root, `initdb` refuses to run, so the server runs as the `postgres` OS
# user (override with DEV_PG_USER) in a folder that user owns. Binaries: $PG_BIN, else the
# usual PostgreSQL 16 locations, else `pg_config --bindir`, else `initdb` on PATH.
set -euo pipefail

readonly MARKER='.asf-dev-pg'
readonly SUPERUSER='postgres'

log() { echo "dev-pg: $*" >&2; }
die() { log "$*"; exit 1; }

usage() {
  sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

find_bin() {
  local d
  if [ -n "${PG_BIN:-}" ]; then
    [ -x "$PG_BIN/initdb" ] || die "PG_BIN=$PG_BIN has no initdb"
    echo "$PG_BIN"
    return
  fi
  for d in /usr/lib/postgresql/16/bin /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin; do
    if [ -x "$d/initdb" ]; then echo "$d"; return; fi
  done
  if command -v pg_config >/dev/null 2>&1; then
    d="$(pg_config --bindir)"
    if [ -x "$d/initdb" ]; then echo "$d"; return; fi
  fi
  if command -v initdb >/dev/null 2>&1; then
    dirname "$(command -v initdb)"
    return
  fi
  die "PostgreSQL 16 binaries not found; set PG_BIN"
}

# Runs a command as the server's OS user: `postgres` when we are root, else ourselves.
as_owner() {
  if [ "$(id -u)" -ne 0 ]; then
    "$@"
  elif command -v runuser >/dev/null 2>&1; then
    runuser -u "$pg_user" -- "$@"
  else
    sudo -u "$pg_user" -- "$@"
  fi
}

# The server has no TCP listener: the port only names its socket (.s.PGSQL.<port>) and lock file
# in the private folder, so any number serves and no TCP port is probed. (A probe hung in the
# factory VM, whose network rule drops the run user's loopback connections: issue #5.)
pick_port() {
  echo $((20000 + RANDOM % 40000))
}

check_dir() {
  [ -n "$1" ] || die "no folder given and DEV_PG_DIR is not set"
  if [ ! -d "$1" ] || [ ! -f "$1/$MARKER" ]; then die "$1 is not a dev-pg folder"; fi
}

cmd_start() {
  local bin version port dir base
  bin="$(find_bin)"
  version="$("$bin/postgres" --version)"
  case "$version" in
    *" 16."*) ;;
    *) die "need PostgreSQL 16, found: $version ($bin)" ;;
  esac

  if [ "$(id -u)" -eq 0 ]; then
    id "$pg_user" >/dev/null 2>&1 || die "running as root needs OS user '$pg_user' (or set DEV_PG_USER)"
    base="${DEV_PG_TMP:-/tmp}" # $TMPDIR may not be reachable by $pg_user
  else
    base="${DEV_PG_TMP:-${TMPDIR:-/tmp}}"
  fi
  dir="$(mktemp -d "${base%/}/asf-pg.XXXXXX")"
  chmod 0700 "$dir"
  touch "$dir/$MARKER"
  if [ "$(id -u)" -eq 0 ]; then chown -R "$pg_user" "$dir"; fi

  port="$(pick_port)"
  log "initdb in $dir (PostgreSQL: $version)"
  (cd "$dir" && as_owner "$bin/initdb" -D "$dir/data" -U "$SUPERUSER" --auth=trust \
    --encoding=UTF8 --locale=C --no-sync >"$dir/initdb.log" 2>&1) ||
    { cat "$dir/initdb.log" >&2; die "initdb failed"; }

  # Unix socket only, in the private folder. Durability off: this database is thrown away.
  cat >>"$dir/data/postgresql.conf" <<EOF

# dev-pg.sh
listen_addresses = ''
port = $port
unix_socket_directories = '$dir'
unix_socket_permissions = 0700
fsync = off
synchronous_commit = off
full_page_writes = off
max_connections = 200
EOF

  (cd "$dir" && as_owner "$bin/pg_ctl" -D "$dir/data" -l "$dir/postgres.log" -w -t 60 start >/dev/null) ||
    { cat "$dir/postgres.log" >&2; die "server did not start"; }

  log "started on socket $dir/.s.PGSQL.$port"
  echo "export DEV_PG_DIR='$dir'"
  echo "export DATABASE_URL='postgresql://$SUPERUSER@localhost:$port/postgres?host=$dir'"
}

cmd_stop() {
  local dir="${1:-${DEV_PG_DIR:-}}" bin
  check_dir "$dir"
  bin="$(find_bin)"
  if [ -f "$dir/data/postmaster.pid" ]; then
    (cd "$dir" && as_owner "$bin/pg_ctl" -D "$dir/data" -m fast -w -t 60 stop >/dev/null) ||
      log "pg_ctl stop failed; removing the folder anyway"
  fi
  rm -rf -- "$dir"
  log "stopped and removed $dir"
}

cmd_status() {
  local dir="${1:-${DEV_PG_DIR:-}}" bin
  check_dir "$dir"
  bin="$(find_bin)"
  (cd "$dir" && as_owner "$bin/pg_ctl" -D "$dir/data" status)
}

cmd_run() {
  [ "${1:-}" = "--" ] && shift
  [ "$#" -gt 0 ] || usage
  local env_lines code
  env_lines="$(cmd_start)"
  eval "$env_lines"
  # errexit is off inside the trap: bash would otherwise abandon the clean-up part way.
  # shellcheck disable=SC2064 # expand DEV_PG_DIR now, not at exit
  trap "set +e; cmd_stop '$DEV_PG_DIR'" EXIT
  set +e
  "$@"
  code=$?
  exit "$code"
}

pg_user="${DEV_PG_USER:-postgres}"

case "${1:-}" in
  start) cmd_start ;;
  stop) shift; cmd_stop "${1:-}" ;;
  status) shift; cmd_status "${1:-}" ;;
  run) shift; cmd_run "$@" ;;
  *) usage ;;
esac
