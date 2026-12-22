#!/usr/bin/env bash
# poc.sh: start and stop the factory on the owner's machine (plan §1 "Every day", §3; WP-16).
#
#   poc.sh up                  Postgres, the VM, the service on 127.0.0.1 and, when slack.yaml
#                              exists, the Slack door. Uses the installed user service if any.
#                              `factory up` runs this, then waits for `status`.
#   poc.sh down [--all]        Stops the Slack door and the service; --all also Postgres and the VM.
#                              Decision 93: with several slots (poc-setup.sh --slots N), `up`,
#                              `restart` and `down --all` do the same to every slot's VM, and the
#                              runner update below covers each of them.
#   poc.sh restart [--kill]    Stops the service and starts it again. --kill ends it with SIGKILL
#                              instead (the crash check of plan-v0.3 §10): on start, the recovery
#                              sweep requeues each interrupted run from its last pushed commit.
#                              Before each start (restart, up, run-service; #33, #36) the install
#                              follows this checkout: pending database migrations are applied and
#                              the VM's runner is replaced when it differs from vm/asf-runner. If
#                              either fails, the service stays stopped and one line says why.
#   poc.sh status              Which local processes run, and any pending database migrations (the
#                              factory's own health: `factory status`).
#   poc.sh install-service     Installs a user service (launchd on macOS, systemd --user on Linux)
#   poc.sh uninstall-service   so the factory starts at login; removes it again.
#   poc.sh run-service         Foreground entries the user-service units call (run-service
#   poc.sh run-slack           starts Postgres and the VM first).
#   poc.sh toolchain-sync <key=value>...
#                              AU-7: installs the VM's toolchains (`factory vm toolchain sync`
#                              passes node=, rust=, rust_components=, packages=): streams
#                              vm/toolchain.sh and the pinned checksum table vm/toolchains.lock
#                              into the VM and runs it as root there. Nothing is fetched here.
#                              With several slots, every slot's VM gets the same sync.
#   poc.sh copy-login <k>      Decision 93: copies slot 1's claude login into slot k's run user
#                              (VM asf-<k>), VM to VM in one pipe, run as asf-run at both ends:
#                              nothing lands on this machine's disk and nothing is printed.
#   poc.sh login <k>           Signs slot k's run user in to claude by hand (interactive), for when
#                              a copied login stops working (k = 1 is the first VM).
#
#   poc.sh --instance <name> <command>   AU-11 (#18): the same, for a named instance (or set
#                              ASF_INSTANCE). Without it: instance `default`, today's install.
#                              The flag may also come after the command (`poc.sh restart
#                              --instance <name>`); two different names are refused, and so is
#                              any word a command does not take.
#   poc.sh instances           Every instance on this machine, its ports and processes.
#
# plan-ofs §7.2 (R1): the service is always started with --config service.yaml; once the applied
# factory is an OFS tree it reads host.yaml beside it instead (setup writes host.yaml for an OFS
# install only). A legacy install, with service.yaml alone, starts exactly as before. An OFS
# install's host.yaml ports are claimed between instances like service.yaml's.
#
# Every path derives from $HOME: config in ~/.config/asf (0700, files 0600), data, logs and
# Postgres in ~/.local/share/asf; a named instance uses ~/.config/asf/instances/<name> and
# ~/.local/share/asf/instances/<name>, its own VM, user services and port block. Nothing here prints a secret. poc-setup.sh sources this file
# for the shared functions; sourcing runs nothing.
#
# Trace export (plan-v0.4 3.1 step 9): when setup's telemetry step saved ~/.config/asf/otlp-endpoint
# and ~/.config/asf/otlp-headers (both 0600), the service starts with OTEL_EXPORTER_OTLP_ENDPOINT
# and OTEL_EXPORTER_OTLP_PROTOCOL set, and with ASF_OTLP_HEADERS_FILE naming the headers file: the
# service reads the ingest key from that file itself, so the key is never in any process's
# environment, where /proc/<pid>/environ would keep it for the process's life (v0.4 review m4).
# With neither file, none of them is set (export off). Nothing is put on a command line, and
# nothing reaches the Slack door or the VM.
#
# Runs on macOS's bash 3.2: no associative arrays, no ${x,,}, no mapfile, no GNU-only flags.

# Paths and names shared with poc-setup.sh (which uses some that this file does not).
# shellcheck disable=SC2034
{
if [ -z "${ASF_CORE_DIR:-}" ]; then
  ASF_CORE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
fi
# AU-11 (#18): values the environment gave before any instance was picked (an override applies to
# whichever instance runs).
ASF_PG_PORT_ENV="${ASF_PG_PORT:-}"
ASF_PG_DIR_ENV="${ASF_PG_DIR:-}"
ASF_PG_ADMIN="asf_owner"
ASF_PG_SERVICE_ROLE="asf_svc"
ASF_PG_DB="asf"
if [ "$(id -u)" -eq 0 ]; then
  ASF_PG_OS_USER="${ASF_PG_OS_USER:-postgres}"
else
  ASF_PG_OS_USER=""
fi
ASF_DEFAULT_API_PORT=7461 # DEFAULT_PORTS in @asf/api
ASF_DEFAULT_MCP_PORT=7462
# The accept page's port when `deploy.accept` names none (DEFAULT_ACCEPT_LISTEN in @asf/api).
ASF_DEFAULT_ACCEPT_PORT=7463
# AU-11: port blocks (instancePortBlock in @asf/api): block n holds API, MCP and the accept page at
# 7461+10n, +1, +2, and names the Postgres socket +3 (never a TCP port). Block 0 is `default`'s,
# whose socket keeps today's number 7463.
ASF_PORT_BLOCK_BASE=7461
ASF_PORT_BLOCK_STEP=10
ASF_PORT_BLOCK_COUNT=100
ASF_DEFAULT_PG_PORT=7463
# An instance name (isInstanceName in @asf/api): a-z, 0-9 and inner hyphens, at most 16.
ASF_INSTANCE_RE='^[a-z]([a-z0-9-]{0,14}[a-z0-9])?$'
}

# ---- instances (AU-11, #18) ----

# Sets every per-instance name from $ASF_INSTANCE (default: `default`, today's install, whose
# folders, VM, services and ports are exactly as before). Any other instance lives in
# ~/.config/asf/instances/<name> and ~/.local/share/asf/instances/<name>, with VM asf-<name>,
# services asf-<name>-service / dev.asf.<name>.service and the port block setup chose for it.
# shellcheck disable=SC2034
asf_instance_paths() {
  local n="${ASF_INSTANCE:-default}"
  if ! [[ $n =~ $ASF_INSTANCE_RE ]]; then
    printf 'error: %s\n' "the instance name must be a-z, 0-9 and inner hyphens, at most 16 characters" >&2
    exit 2
  fi
  ASF_INSTANCE=$n
  if [ "$n" = default ]; then
    ASF_CONFIG_DIR="$HOME/.config/asf"
    ASF_DATA_DIR="$HOME/.local/share/asf"
    ASF_VM_NAME="asf"
    ASF_VM_ALIAS="asf-vm"
    ASF_UNIT_SERVICE="asf-service"
    ASF_UNIT_SLACK="asf-slack"
    ASF_LAUNCHD_SERVICE="dev.asf.service"
    ASF_LAUNCHD_SLACK="dev.asf.slack"
  else
    ASF_CONFIG_DIR="$HOME/.config/asf/instances/$n"
    ASF_DATA_DIR="$HOME/.local/share/asf/instances/$n"
    ASF_VM_NAME="asf-$n"
    ASF_VM_ALIAS="asf-$n-vm"
    ASF_UNIT_SERVICE="asf-$n-service"
    ASF_UNIT_SLACK="asf-$n-slack"
    ASF_LAUNCHD_SERVICE="dev.asf.$n.service"
    ASF_LAUNCHD_SLACK="dev.asf.$n.slack"
  fi
  ASF_STATE_DIR="$ASF_CONFIG_DIR/setup"
  ASF_LOG_DIR="$ASF_DATA_DIR/logs"
  ASF_RUN_DIR="$ASF_DATA_DIR/run"
  ASF_MIRROR_DIR="$ASF_DATA_DIR/mirrors"
  ASF_SERVICE_YAML="$ASF_CONFIG_DIR/service.yaml"
  # plan-ofs §7.2 (WP8b): the host file of an install whose factory is an OFS tree, beside
  # service.yaml (which start still reads first in R1). Absent on a legacy install.
  ASF_HOST_YAML="$ASF_CONFIG_DIR/host.yaml"
  ASF_SLACK_YAML="$ASF_CONFIG_DIR/slack.yaml"
  ASF_API_TOKEN="$ASF_CONFIG_DIR/api-token"
  # The Slack door's own API token: the service knows a door by its token (review m2).
  ASF_SLACK_API_TOKEN="$ASF_CONFIG_DIR/api-token-slack"
  ASF_SLACK_TEAM_API_TOKEN="$ASF_CONFIG_DIR/api-token-slack-team"
  # GH-115 part 2: the web console server's own API token. The console server holds this file only,
  # never the CLI's api-token.
  ASF_CONSOLE_API_TOKEN="$ASF_CONFIG_DIR/api-token-console"
  # The owner's Langfuse project (plan-v0.4 3.1 step 9): the OTLP base endpoint, and the headers in
  # OTEL_EXPORTER_OTLP_HEADERS form (the ingest key and x-langfuse-ingestion-version). Host only.
  ASF_OTLP_ENDPOINT="$ASF_CONFIG_DIR/otlp-endpoint"
  ASF_OTLP_HEADERS="$ASF_CONFIG_DIR/otlp-headers"
  ASF_APP_KEY="$ASF_CONFIG_DIR/github-app.pem"
  ASF_VM_KEY="$ASF_CONFIG_DIR/vm_ed25519"
  ASF_VM_KNOWN_HOSTS="$ASF_CONFIG_DIR/vm_known_hosts"
  ASF_SSH_CONFIG="$ASF_CONFIG_DIR/ssh_config"
  ASF_VM_TARGET="asf-ctl@$ASF_VM_ALIAS"
  if [ -n "$ASF_PG_DIR_ENV" ]; then
    ASF_PG_DIR="$ASF_PG_DIR_ENV"
  elif [ "$(id -u)" -eq 0 ]; then
    # initdb refuses root (CI, test containers): the cluster belongs to the `postgres` OS user, in
    # a folder that user can reach (root's home usually is not).
    if [ "$n" = default ]; then ASF_PG_DIR=/var/lib/asf/pg; else ASF_PG_DIR="/var/lib/asf/instances/$n/pg"; fi
  else
    ASF_PG_DIR="$ASF_DATA_DIR/pg"
  fi
  ASF_PG_SOCKET_DIR="$ASF_PG_DIR/run"
  asf_instance_ports
  asf_slot_use 1
}

# The Postgres socket number: the environment's, else the port block's (`default`: 7463).
asf_instance_ports() {
  local base
  if [ -n "$ASF_PG_PORT_ENV" ]; then
    ASF_PG_PORT="$ASF_PG_PORT_ENV"
    return 0
  fi
  base="$(asf_state_get port-base)"
  if [ "$ASF_INSTANCE" != default ] && [ -n "$base" ]; then
    ASF_PG_PORT=$((base + 3))
  else
    ASF_PG_PORT=$ASF_DEFAULT_PG_PORT
  fi
}

# Every instance on this machine, one name per line: `default` when it has a setup, then the
# named ones under ~/.config/asf/instances.
asf_instance_names() {
  local d n
  if [ -d "$HOME/.config/asf/setup" ] || [ -f "$HOME/.config/asf/service.yaml" ] || [ -f "$HOME/.config/asf/host.yaml" ]; then
    printf 'default\n'
  fi
  for d in "$HOME/.config/asf/instances"/*; do
    [ -d "$d" ] || continue
    n="$(basename "$d")"
    if [ "$n" != default ] && [[ $n =~ $ASF_INSTANCE_RE ]]; then printf '%s\n' "$n"; fi
  done
}

asf_instance_config_dir() { # name → its config folder
  if [ "$1" = default ]; then printf '%s\n' "$HOME/.config/asf"; else printf '%s\n' "$HOME/.config/asf/instances/$1"; fi
}

# The port an instance's accept page binds, or nothing when its service.yaml has no `deploy.accept`:
# `deploy.accept.listen.port`, else the page's default (7463, in the default instance's block).
# #18: a named instance that turns the page on without a port would bind the default's, so its own
# `up` checks that port like the API and MCP ports. With `explicit`, only a written port is printed:
# that is what an instance claims, so a misconfigured instance never blocks the default's `up`.
asf_instance_accept_port() { # name [explicit]
  local p what
  while read -r p what; do
    [ "$what" = accept ] || continue
    if [ "$p" != - ]; then
      printf '%s\n' "$p"
    elif [ "${2:-}" != explicit ]; then
      printf '%s\n' "$ASF_DEFAULT_ACCEPT_PORT"
    fi
  done < <(asf_yaml_ports "$(asf_instance_config_dir "$1")/service.yaml")
}

# The ports a service.yaml names, one `<port> <what>` per line: `api` and `mcp` (ports.*),
# `postgres` (the Postgres URL's socket number) and, when `deploy.accept` is set, `accept`
# (deploy.accept.listen.port, or `-` when it names none). Nothing for a missing file. Parsed with
# node and the `yaml` package this checkout installs; without them (before `pnpm install`), a
# line-based reading of the layout setup writes (two-space indents, block style).
asf_yaml_ports() { # file
  local node
  [ -f "$1" ] && [ -r "$1" ] || return 0
  node="$(asf_node)"
  # shellcheck disable=SC2016 # JavaScript template literals, not shell expansions.
  if [ -x "$node" ] && "$node" -e '
    const { readFileSync } = require("node:fs");
    const { createRequire } = require("node:module");
    const { parse } = createRequire(`${process.argv[2]}/packages/service/package.json`)("yaml");
    const doc = parse(readFileSync(process.argv[1], "utf8")) ?? {};
    const port = (v) => (Number.isInteger(v) && v > 0 && v < 65536 ? v : null);
    const out = [];
    const p = doc.ports ?? {};
    if (port(p.api)) out.push(`${p.api} api`);
    if (port(p.mcp)) out.push(`${p.mcp} mcp`);
    if (typeof doc.postgres?.url === "string") {
      try {
        const n = Number(new URL(doc.postgres.url).port);
        if (port(n)) out.push(`${n} postgres`);
      } catch {}
    }
    const a = doc.deploy?.accept;
    if (a !== undefined && a !== null && a !== false) out.push(`${port(a?.listen?.port) ?? "-"} accept`);
    if (out.length) console.log(out.join("\n"));
  ' "$1" "$ASF_CORE_DIR" 2>/dev/null; then
    return 0
  fi
  awk '
    /^[[:space:]]*#/ { next }
    /^[^[:space:]#]/ { top = $1; sub2 = "" }
    top == "ports:" && $1 == "api:" { print $2, "api" }
    top == "ports:" && $1 == "mcp:" { print $2, "mcp" }
    top == "postgres:" && $1 == "url:" { if (match($0, /localhost:[0-9]+/)) print substr($0, RSTART + 10, RLENGTH - 10), "postgres" }
    top == "deploy:" && /^  [A-Za-z]/ { sub2 = $1; if (sub2 == "accept:") on = 1 }
    top == "deploy:" && sub2 == "accept:" && match($0, /(^|[{,[:space:]])port:[[:space:]]*[0-9]+/) {
      s = substr($0, RSTART, RLENGTH); sub(/.*port:[[:space:]]*/, "", s); acc = s
    }
    END { if (on) print (acc != "" ? acc : "-"), "accept" }
  ' "$1"
}

# The ports an instance claims, one `<port> <what>` per line: from its service.yaml (ports.api,
# ports.mcp, the Postgres URL's socket number, an accept page port it wrote) and its setup state.
asf_instance_claims() { # name
  local dir base p what
  dir="$(asf_instance_config_dir "$1")"
  while read -r p what; do
    # Only a written accept port is claimed (see asf_instance_accept_port).
    if [ "$what" != accept ] || [ "$p" != - ]; then printf '%s %s\n' "$p" "$what"; fi
  done < <(asf_yaml_ports "$dir/service.yaml")
  # plan-ofs §7.2 (WP8b): an OFS install's host.yaml names its ports and Postgres too (nothing for a
  # legacy install, which has none).
  asf_yaml_ports "$dir/host.yaml"
  base="$(head -n 1 "$dir/setup/port-base" 2>/dev/null || true)"
  case "$base" in
    '' | *[!0-9]*) ;;
    *) printf '%s block\n%s block\n%s block\n%s block\n' "$base" $((base + 1)) $((base + 2)) $((base + 3)) ;;
  esac
  if [ "$1" = default ]; then
    # `default` without a port block holds block 0 (its ports are the defaults unless set).
    if [ -z "$base" ]; then printf '7461 block\n7462 block\n7463 block\n'; fi
  fi
}

# Prints `<instance> <what>` when another instance claims `port`; fails when none does. Another
# instance's accept page on a port this instance claims (its block or ports.*) is that instance's
# mistake: it is refused at its own `up`, and never blocks this one.
asf_port_claimed_by_other() { # port
  local n p what own=''
  if asf_instance_claims "$ASF_INSTANCE" | awk -v p="$1" '$1 == p && $2 != "accept" { f = 1 } END { exit !f }'; then
    own=1
  fi
  while IFS= read -r n; do
    [ "$n" != "$ASF_INSTANCE" ] || continue
    while read -r p what; do
      if [ "$p" = "$1" ] && { [ "$what" != accept ] || [ -z "$own" ]; }; then
        printf '%s %s\n' "$n" "$what"
        return 0
      fi
    done < <(asf_instance_claims "$n")
  done < <(asf_instance_names)
  return 1
}

# Succeeds when nothing listens on 127.0.0.1:port (a bind test with node, which setup requires).
asf_port_free() { # port
  local node
  node="$(asf_node)"
  [ -x "$node" ] || return 0
  "$node" -e '
    const s = require("net").createServer();
    s.once("error", () => process.exit(1));
    s.listen({ host: "127.0.0.1", port: Number(process.argv[1]), exclusive: true }, () => s.close(() => process.exit(0)));
  ' "$1" >/dev/null 2>&1
}

# The first port block (n >= 1) no other instance claims and whose three TCP ports are free now.
asf_pick_port_block() {
  local n base p ok
  n=1
  while [ "$n" -lt "$ASF_PORT_BLOCK_COUNT" ]; do
    base=$((ASF_PORT_BLOCK_BASE + ASF_PORT_BLOCK_STEP * n))
    ok=1
    for p in "$base" $((base + 1)) $((base + 2)) $((base + 3)); do
      if asf_port_claimed_by_other "$p" >/dev/null; then
        ok=0
        break
      fi
    done
    if [ "$ok" = 1 ]; then
      for p in "$base" $((base + 1)) $((base + 2)); do
        if ! asf_port_free "$p"; then
          ok=0
          break
        fi
      done
    fi
    if [ "$ok" = 1 ]; then
      printf '%s\n' "$base"
      return 0
    fi
    n=$((n + 1))
  done
  return 1
}

# Before `up`: this instance's API and MCP ports must not be another instance's (named in the
# error), and, when the service is not running yet, nothing may hold them.
# This instance's TCP listeners, one `<port> <what>` per line: the API, MCP and, when
# `deploy.accept` is set, the accept page (#18).
asf_own_ports() {
  local accept
  printf '%s api\n%s mcp\n' "$(asf_api_port)" "$(asf_mcp_port)"
  accept="$(asf_instance_accept_port "$ASF_INSTANCE")"
  if [ -n "$accept" ]; then printf '%s accept\n' "$accept"; fi
}

asf_check_ports() {
  local p what other fix base
  while read -r p what; do
    if other="$(asf_port_claimed_by_other "$p")"; then
      fix="give one of them another port block (setup --instance <name>)"
      base="$(asf_state_get port-base)"
      if [ "$what" = accept ] && [ -n "$base" ]; then
        fix="set deploy.accept.listen.port: $((base + 2)) (this instance's block) in $ASF_SERVICE_YAML"
      fi
      asf_die "port $p ($what) is also instance '${other% *}''s (${other#* }, $(asf_instance_config_dir "${other% *}")/service.yaml): $fix"
    fi
  done < <(asf_own_ports)
}

asf_check_ports_free() {
  local p what
  while read -r p what; do
    if ! asf_port_free "$p"; then
      asf_die "port $p ($what) of instance '$ASF_INSTANCE' is in use by another program (factory instances lists the factories here)"
    fi
  done < <(asf_own_ports)
}

# ---- output ----

asf_say() { printf '%s\n' "$*"; }
asf_ok() { printf '   ok: %s\n' "$*"; }
asf_skip() { printf '   skipped: %s\n' "$*"; }
asf_warn() { printf '   warning: %s\n' "$*" >&2; }
asf_die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

# ---- private files ----

asf_private_dir() {
  mkdir -p "$1"
  chmod 0700 "$1"
}

# Writes stdin to $1 as a 0600 file, atomically (a temp file in the same folder, then rename).
asf_write_private() {
  local dest=$1 dir tmp
  dir="$(dirname "$dest")"
  asf_private_dir "$dir"
  tmp="$(mktemp "$dir/.asf-tmp.XXXXXX")"
  chmod 0600 "$tmp"
  if ! cat >"$tmp"; then
    rm -f "$tmp"
    return 1
  fi
  mv -f "$tmp" "$dest"
}

# AU-9 (issue #3): an API token file holds one line of 32 to 256 characters of
# [A-Za-z0-9._~+/=-]. Bash builtins only: BSD grep caps a repetition bound at 255 (RE_DUP_MAX), so
# `{32,256}` errored on macOS and every setup run replaced a valid token.
asf_token_ok() {
  local t='' n
  [ -s "$1" ] || return 1
  n="$(wc -l <"$1" | tr -d ' ')"
  [ "$n" -le 1 ] || return 1
  IFS= read -r t <"$1" || [ -n "$t" ] || return 1
  [ "${#t}" -ge 32 ] && [ "${#t}" -le 256 ] || return 1
  case $t in *[!A-Za-z0-9._~+/=-]*) return 1 ;; esac
  return 0
}

asf_state_get() {
  local f="$ASF_STATE_DIR/$1"
  [ -f "$f" ] || return 0
  head -n 1 "$f" | tr -d '\r\n'
}

asf_state_set() {
  printf '%s\n' "$2" | asf_write_private "$ASF_STATE_DIR/$1"
}

# AU-11: a named instance's ports come from its port block (setup state `port-base`); `default`
# has none, so its ports are as before.
asf_api_port() {
  local p b
  p="$(asf_state_get api-port)"
  b="$(asf_state_get port-base)"
  if [ -z "$p" ] && [ -n "$b" ]; then p=$b; fi
  printf '%s\n' "${p:-$ASF_DEFAULT_API_PORT}"
}

asf_mcp_port() {
  local p b
  p="$(asf_state_get mcp-port)"
  b="$(asf_state_get port-base)"
  if [ -z "$p" ] && [ -n "$b" ]; then p=$((b + 1)); fi
  printf '%s\n' "${p:-$ASF_DEFAULT_MCP_PORT}"
}

# AU-11: the `--instance <name>` arguments that bring a child back to this instance (none for `default`).
asf_instance_args() {
  if [ "$ASF_INSTANCE" != default ]; then printf '%s\n' --instance "$ASF_INSTANCE"; fi
}

asf_node() { printf '%s\n' "${ASF_NODE:-$(command -v node || true)}"; }

# ---- Postgres (plan §8, decision D15): native PostgreSQL 16, unix socket only ----

asf_pg_bin() {
  local d
  if [ -n "${PG_BIN:-}" ]; then
    [ -x "$PG_BIN/initdb" ] || return 1
    printf '%s\n' "$PG_BIN"
    return 0
  fi
  for d in /usr/lib/postgresql/16/bin /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin \
    /Applications/Postgres.app/Contents/Versions/16/bin; do
    if [ -x "$d/initdb" ]; then
      printf '%s\n' "$d"
      return 0
    fi
  done
  if command -v pg_config >/dev/null 2>&1; then
    d="$(pg_config --bindir)"
    if [ -x "$d/initdb" ]; then
      printf '%s\n' "$d"
      return 0
    fi
  fi
  if command -v initdb >/dev/null 2>&1; then
    dirname "$(command -v initdb)"
    return 0
  fi
  return 1
}

# Autonomy review fixes (C-L3): the conflict fix runs `git merge-tree --write-tree` (git >= 2.38).
asf_git_version() { # → "2.43.0", or nothing
  git --version 2>/dev/null | awk '{ print $3 }'
}

asf_git_merge_tree_ok() { # [version] → 0 when it is 2.38 or later
  local v=${1:-$(asf_git_version)} major minor
  major=${v%%.*}
  minor=${v#*.}
  minor=${minor%%.*}
  case "$major$minor" in '' | *[!0-9]*) return 1 ;; esac
  [ "$major" -gt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -ge 38 ]; }
}

asf_pg_version_ok() {
  local bin=$1 v
  v="$("$bin/postgres" --version 2>/dev/null || true)"
  case "$v" in
    *" 16."*) return 0 ;;
    *) return 1 ;;
  esac
}

# Runs a command as the cluster's OS user (only differs from us when we are root).
asf_pg_as_owner() {
  if [ -z "$ASF_PG_OS_USER" ]; then
    "$@"
  elif command -v runuser >/dev/null 2>&1; then
    runuser -u "$ASF_PG_OS_USER" -- "$@"
  else
    sudo -u "$ASF_PG_OS_USER" -- "$@"
  fi
}

asf_pg_running() {
  local bin
  bin="$(asf_pg_bin)" || return 1
  [ -f "$ASF_PG_DIR/data/PG_VERSION" ] || return 1
  (cd / && asf_pg_as_owner "$bin/pg_ctl" -D "$ASF_PG_DIR/data" status >/dev/null 2>&1)
}

asf_pg_init() {
  local bin=$1
  case "$ASF_PG_DIR" in
    *\'* | *\\*) asf_die "the Postgres folder path must not contain quotes or backslashes: $ASF_PG_DIR" ;;
  esac
  if [ -f "$ASF_PG_DIR/data/PG_VERSION" ]; then return 0; fi
  if [ -n "$ASF_PG_OS_USER" ]; then
    id "$ASF_PG_OS_USER" >/dev/null 2>&1 || asf_die "running as root needs the OS user '$ASF_PG_OS_USER' (or set ASF_PG_OS_USER)"
    mkdir -p "$ASF_PG_DIR"
    chown "$ASF_PG_OS_USER" "$ASF_PG_DIR"
    chmod 0700 "$ASF_PG_DIR"
  else
    asf_private_dir "$ASF_PG_DIR"
  fi
  asf_pg_as_owner mkdir -p "$ASF_PG_SOCKET_DIR"
  asf_pg_as_owner chmod 0700 "$ASF_PG_SOCKET_DIR"
  (cd / && asf_pg_as_owner "$bin/initdb" -D "$ASF_PG_DIR/data" -U "$ASF_PG_ADMIN" --auth=trust \
    --encoding=UTF8 --locale=C >"$ASF_RUN_DIR/initdb.log" 2>&1) || {
    cat "$ASF_RUN_DIR/initdb.log" >&2
    asf_die "initdb failed"
  }
  # Unix socket only, in a 0700 folder: only this OS user (and root) can connect, so `trust`
  # authentication admits nobody else. No TCP listener at all.
  asf_pg_as_owner tee -a "$ASF_PG_DIR/data/postgresql.conf" >/dev/null <<EOF

# poc-setup.sh (plan §8): private, unix socket only
listen_addresses = ''
port = $ASF_PG_PORT
unix_socket_directories = '$ASF_PG_SOCKET_DIR'
unix_socket_permissions = 0700
EOF
}

asf_pg_start() {
  local bin
  bin="$(asf_pg_bin)" || asf_die "PostgreSQL 16 binaries not found (set PG_BIN)"
  asf_private_dir "$ASF_RUN_DIR"
  asf_pg_init "$bin"
  if asf_pg_running; then return 0; fi
  asf_pg_as_owner mkdir -p "$ASF_PG_SOCKET_DIR"
  (cd / && asf_pg_as_owner "$bin/pg_ctl" -D "$ASF_PG_DIR/data" -l "$ASF_PG_DIR/postgres.log" -w -t 60 start >/dev/null) || {
    asf_pg_as_owner tail -n 20 "$ASF_PG_DIR/postgres.log" >&2 || true
    asf_die "Postgres did not start (log: $ASF_PG_DIR/postgres.log)"
  }
}

asf_pg_stop() {
  local bin
  bin="$(asf_pg_bin)" || return 0
  asf_pg_running || return 0
  (cd / && asf_pg_as_owner "$bin/pg_ctl" -D "$ASF_PG_DIR/data" -m fast -w -t 60 stop >/dev/null)
}

# psql as the cluster's superuser; prints tuples only.
asf_pg_psql() {
  local db=$1 sql=$2 bin
  bin="$(asf_pg_bin)" || return 1
  PGOPTIONS="-c client_min_messages=warning" "$bin/psql" -X -q -v ON_ERROR_STOP=1 -h "$ASF_PG_SOCKET_DIR" -p "$ASF_PG_PORT" -U "$ASF_PG_ADMIN" -d "$db" -tAc "$sql"
}

asf_pg_url() { # role
  printf 'postgresql://%s@localhost:%s/%s?host=%s\n' "$1" "$ASF_PG_PORT" "$ASF_PG_DB" "$ASF_PG_SOCKET_DIR"
}

# node-pg-migrate's own entry, run with the factory's node (asf_node): the .bin shim runs whatever
# `node` the PATH names, and a user service's PATH is the one frozen when it was installed.
asf_pg_migrate_cmd() { printf '%s\n' "$ASF_CORE_DIR/packages/store/node_modules/node-pg-migrate/bin/node-pg-migrate.js"; }

# Creates the database, migrates it as the owner role, and makes the service's login role: a
# member of asf_service that never owns a table (an owner would bypass the run_log grants).
asf_pg_migrate() {
  local migrate node log
  if [ "$(asf_pg_psql postgres "SELECT 1 FROM pg_database WHERE datname = '$ASF_PG_DB'")" != 1 ]; then
    asf_pg_psql postgres "CREATE DATABASE $ASF_PG_DB" >/dev/null || return 1
  fi
  migrate="$(asf_pg_migrate_cmd)"
  [ -f "$migrate" ] || asf_die "node-pg-migrate not found: run pnpm install --frozen-lockfile in core/"
  node="$(asf_node)"
  [ -x "$node" ] || asf_die "node not found"
  log="$ASF_RUN_DIR/migrate.log"
  # Waits for the advisory lock, as the store's migrate() does: a restart and a user-service start
  # that migrate together apply each migration once (the second finds nothing to do).
  (cd "$ASF_CORE_DIR/packages/store" && DATABASE_URL="$(asf_pg_url "$ASF_PG_ADMIN")" \
    "$node" "$migrate" up --migrations-dir migrations --database-url-var DATABASE_URL --advisory-lock-mode wait >"$log" 2>&1) || {
    tail -n 30 "$log" >&2
    asf_die "migration failed (log: $log)"
  }
  asf_pg_psql "$ASF_PG_DB" "DO \$\$ BEGIN CREATE ROLE $ASF_PG_SERVICE_ROLE LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$" >/dev/null || return 1
  asf_pg_psql "$ASF_PG_DB" "GRANT asf_service TO $ASF_PG_SERVICE_ROLE" >/dev/null
}

# #33: the migrations of this checkout the database has not run, one name per line (as
# node-pg-migrate records them: the file name without .sql), read as the owner role (the service's
# role cannot read pgmigrations). Fails when Postgres does not answer.
asf_pg_pending() {
  local have table applied='' f n
  have="$(asf_pg_psql postgres "SELECT 1 FROM pg_database WHERE datname = '$ASF_PG_DB'")" || return 1
  if [ "$have" = 1 ]; then
    table="$(asf_pg_psql "$ASF_PG_DB" "SELECT to_regclass('public.pgmigrations') IS NOT NULL")" || return 1
    if [ "$table" = t ]; then
      applied="$(asf_pg_psql "$ASF_PG_DB" "SELECT name FROM pgmigrations")" || return 1
    fi
  fi
  for f in "$ASF_CORE_DIR/packages/store/migrations"/*.sql; do
    [ -f "$f" ] || continue
    n="$(basename "$f" .sql)"
    printf '%s\n' "$applied" | grep -Fqx -- "$n" || printf '%s\n' "$n"
  done
}

# "<n> (<first> … <last>)", or "1 (<name>)", for a list of migration names.
asf_pg_pending_line() {
  local count first last
  count="$(printf '%s\n' "$1" | wc -l | tr -d ' ')"
  first="$(printf '%s\n' "$1" | head -n 1)"
  last="$(printf '%s\n' "$1" | tail -n 1)"
  if [ "$count" = 1 ]; then printf '%s (%s)\n' "$count" "$first"; else printf '%s (%s … %s)\n' "$count" "$first" "$last"; fi
}

# #33: before the service starts (never under a running one), applies this checkout's pending
# migrations with setup's asf_pg_migrate. One line either way; on failure the service stays down.
asf_pg_migrate_pending() {
  local pending log="$ASF_RUN_DIR/migrate.log"
  pending="$(asf_pg_pending)" ||
    asf_die "cannot read the database's migrations (Postgres on $ASF_PG_SOCKET_DIR): the service was not started"
  if [ -z "$pending" ]; then
    asf_ok "database schema matches this checkout"
    return 0
  fi
  # Everything asf_pg_migrate says on failure (psql's errors too) goes to the same log.
  asf_private_dir "$ASF_RUN_DIR"
  if ! (asf_pg_migrate) >/dev/null 2>>"$log"; then
    asf_die "$(asf_pg_pending_line "$pending") database migrations failed (log: $log): the service was not started; fix it, then scripts/poc.sh restart"
  fi
  asf_ok "applied $(asf_pg_pending_line "$pending") database migrations"
}

# ---- the VM (plan §3): Lima, `mounts: []` ----

asf_have_lima() { command -v limactl >/dev/null 2>&1; }

asf_vm_status() { # [VM name] → Running, Stopped, … or nothing when the VM does not exist
  asf_have_lima || return 0
  limactl list --format '{{.Name}} {{.Status}}' 2>/dev/null | awk -v n="${1:-$ASF_VM_NAME}" '$1 == n { print $2 }'
}

asf_vm_ssh_port() { # [VM name]
  limactl list --format '{{.Name}} {{.SSHLocalPort}}' 2>/dev/null | awk -v n="${1:-$ASF_VM_NAME}" '$1 == n { print $2 }'
}

# ---- slots (decision 93): one Lima VM per live step ----
#
# Slot 1 is the instance's VM (`asf`, or `asf-<name>`). Slot k >= 2 is a second VM built exactly
# like it (vm/lima.yaml, vm/provision.sh, the root runner, one run user asf-run): `asf-<k>` for
# `default`, `asf-<k>-<name>` for a named instance (an instance name starts with a letter, so the
# two never meet), ssh alias `<vm>-vm`, its own asf-ctl key (vm_ed25519-<k>) and known-hosts file
# (vm_known_hosts-<k>). Setup keeps the count (state `vm-slots`, --slots, 1 to 4); without it there
# is one slot and everything below does exactly what it did before.

ASF_VM_MAX_SLOTS=4

asf_vm_slots() { # how many slots setup made: 1 unless its state says 2 to 4
  local n
  n="$(asf_state_get vm-slots)"
  case "$n" in
    [2-4]) printf '%s\n' "$n" ;;
    *) printf '1\n' ;;
  esac
}

asf_slot_vm_name() { # k → slot k's Lima VM
  if [ "$1" = 1 ]; then
    if [ "$ASF_INSTANCE" = default ]; then printf 'asf\n'; else printf 'asf-%s\n' "$ASF_INSTANCE"; fi
  elif [ "$ASF_INSTANCE" = default ]; then
    printf 'asf-%s\n' "$1"
  else
    printf 'asf-%s-%s\n' "$1" "$ASF_INSTANCE"
  fi
}

asf_slot_vm_alias() { printf '%s-vm\n' "$(asf_slot_vm_name "$1")"; } # k → its ssh alias

asf_slot_vm_key() { # k → the service's asf-ctl key for slot k's VM
  if [ "$1" = 1 ]; then printf '%s\n' "$ASF_CONFIG_DIR/vm_ed25519"; else printf '%s\n' "$ASF_CONFIG_DIR/vm_ed25519-$1"; fi
}

asf_slot_known_hosts() { # k → the file holding slot k's VM host key
  if [ "$1" = 1 ]; then printf '%s\n' "$ASF_CONFIG_DIR/vm_known_hosts"; else printf '%s\n' "$ASF_CONFIG_DIR/vm_known_hosts-$1"; fi
}

# Makes slot k's VM "the VM" for every function below (ASF_VM_NAME, its alias, key, known hosts
# and ssh target). ASF_SLOT_TAG starts each line said about a slot k >= 2 and ASF_SLOT_SFX names
# its logs; both are empty for slot 1, so slot 1's lines and logs are as before.
# shellcheck disable=SC2034
# No command substitution here (the same names as asf_slot_vm_name and friends): every source of
# this file and every asf_in_slot runs it, so it forks nothing.
asf_slot_use() { # k
  ASF_VM_SLOT=$1
  if [ "$1" = 1 ]; then
    ASF_SLOT_TAG=''
    ASF_SLOT_SFX=''
    if [ "$ASF_INSTANCE" = default ]; then ASF_VM_NAME=asf; else ASF_VM_NAME="asf-$ASF_INSTANCE"; fi
  else
    ASF_SLOT_SFX="-$1"
    if [ "$ASF_INSTANCE" = default ]; then ASF_VM_NAME="asf-$1"; else ASF_VM_NAME="asf-$1-$ASF_INSTANCE"; fi
    ASF_SLOT_TAG="slot $1 ($ASF_VM_NAME): "
  fi
  ASF_VM_ALIAS="$ASF_VM_NAME-vm"
  ASF_VM_KEY="$ASF_CONFIG_DIR/vm_ed25519$ASF_SLOT_SFX"
  ASF_VM_KNOWN_HOSTS="$ASF_CONFIG_DIR/vm_known_hosts$ASF_SLOT_SFX"
  ASF_VM_TARGET="asf-ctl@$ASF_VM_ALIAS"
}

# Runs the command with slot k's VM as the VM, then makes slot 1's the VM again. No subshell: a
# failure ends the run as it would for slot 1, and setup's to-do list keeps what the command adds.
asf_in_slot() { # k, command...
  local k=$1 rc
  shift
  asf_slot_use "$k"
  "$@"
  rc=$?
  asf_slot_use 1
  return "$rc"
}

asf_vm_each_slot() { # command...: runs it once for each slot k >= 2 (never with one slot)
  local k=2 n
  n="$(asf_vm_slots)"
  while [ "$k" -le "$n" ]; do
    asf_in_slot "$k" "$@"
    k=$((k + 1))
  done
}

asf_instance_flag() { # ` --instance <name>` for a named instance, nothing for `default`
  if [ "$ASF_INSTANCE" != default ]; then printf ' --instance %s' "$ASF_INSTANCE"; fi
}

# A slot number given on the command line: one digit, from `min` to the slot count.
asf_slot_arg() { # command, min, value
  local n
  n="$(asf_vm_slots)"
  if ! [[ ${3:-} =~ ^[1-9]$ ]] || [ "$3" -lt "$2" ] || [ "$3" -gt "$n" ]; then
    if [ "$n" -lt "$2" ]; then
      asf_die "$1: this instance has $n slot; scripts/poc-setup.sh$(asf_instance_flag) --slots N (N up to $ASF_VM_MAX_SLOTS) adds more"
    fi
    asf_die "$1 takes a slot number from $2 to $n"
  fi
}

# One Host block of the ssh config file (below).
asf_vm_ssh_block() { # k, port
  cat <<EOF
Host $(asf_slot_vm_alias "$1")
  HostName 127.0.0.1
  Port $2
  User asf-ctl
  HostKeyAlias $(asf_slot_vm_alias "$1")
  UserKnownHostsFile "$(asf_slot_known_hosts "$1")"
  StrictHostKeyChecking yes
  IdentityFile "$(asf_slot_vm_key "$1")"
  IdentitiesOnly yes
  ForwardAgent no
  ForwardX11 no
  PermitLocalCommand no
  ControlMaster no
EOF
}

# The service reaches the VM as `asf-ctl@asf-vm` through this file (`ssh -F`, named by
# service.yaml `vm.sshConfigPath`); the owner's ~/.ssh/config is never edited. Lima may pick a
# new local ssh port at each start, so `up` rewrites it every time. Decision 93: the one file holds
# a Host block per slot. A slot whose VM has no port now (missing, or stopped) is left out until
# it starts; only the slot being started must have one.
asf_vm_write_ssh_config() {
  local port k n p
  port="$(asf_vm_ssh_port)"
  case "$port" in
    '' | *[!0-9]*) asf_die "${ASF_SLOT_TAG}cannot read the VM's ssh port from limactl" ;;
  esac
  n="$(asf_vm_slots)"
  {
    printf '%s\n' "# Written by core/scripts/poc.sh: the factory VM's runner login (plan §3). Rewritten at each start."
    k=1
    while [ "$k" -le "$n" ]; do
      if [ "$k" = "$ASF_VM_SLOT" ]; then
        p=$port
      else
        p="$(asf_vm_ssh_port "$(asf_slot_vm_name "$k")")"
        case "$p" in '' | 0 | *[!0-9]*) p='' ;; esac
      fi
      if [ -n "$p" ]; then
        if [ "$k" != 1 ]; then printf '\n'; fi
        asf_vm_ssh_block "$k" "$p"
      fi
      k=$((k + 1))
    done
  } | asf_write_private "$ASF_SSH_CONFIG"
}

asf_vm_start() {
  local st log="$ASF_RUN_DIR/limactl-start$ASF_SLOT_SFX.log"
  st="$(asf_vm_status)"
  [ -n "$st" ] || return 1
  if [ "$st" != Running ]; then
    limactl start --tty=false "$ASF_VM_NAME" >"$log" 2>&1 || {
      tail -n 20 "$log" >&2
      asf_die "${ASF_SLOT_TAG}the VM did not start (log: $log)"
    }
  fi
  asf_vm_write_ssh_config
}

asf_vm_stop() {
  [ "$(asf_vm_status)" = Running ] || return 0
  limactl stop "$ASF_VM_NAME" >/dev/null 2>&1 || asf_warn "limactl stop failed"
}

# Streams a staged provisioning folder into the VM and runs vm/provision.sh there as root, with
# --runner-only <sha256> when given (#36: the VM refuses a runner of another hash). No host folder
# is mounted: the files travel as a tar on stdin, into a folder of this call's own (root's, 0700,
# removed when it ends), so two provisionings never share one. Setup's VM step and
# asf_vm_runner_sync both provision through here.
asf_vm_provision() { # stage folder, log file, [--runner-only <sha256>]
  # shellcheck disable=SC2016 # the script runs in the VM
  local script='set -e; d=$(mktemp -d /var/lib/asf-provision.XXXXXX); trap '\''rm -rf -- "$d"'\'' EXIT; tar -x -f - -C "$d" --no-same-owner; bash "$d/provision.sh" --src "$d"'
  case "${3:-}" in
    '') ;;
    --runner-only)
      [[ ${4:-} =~ ^[0-9a-f]{64}$ ]] || asf_die "asf_vm_provision: --runner-only needs a SHA-256"
      script="$script --runner-only $4"
      ;;
    *) asf_die "asf_vm_provision: unknown option ${3:-}" ;;
  esac
  tar -C "$1" -cf - . | limactl shell --workdir / "$ASF_VM_NAME" sudo bash -c "$script" >"$2" 2>&1
}

asf_sha256() { # file → its SHA-256, lowercase hex
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum <"$1" | awk '{ print $1 }'
  else
    shasum -a 256 <"$1" | awk '{ print $1 }'
  fi
}

ASF_VM_RUNNER=/usr/local/lib/asf/asf-runner

# The installed runner's SHA-256 (the runner is 0755: no sudo needed), or nothing when unreadable.
asf_vm_runner_hash() {
  local h
  h="$(limactl shell --workdir / "$ASF_VM_NAME" sha256sum "$ASF_VM_RUNNER" 2>/dev/null | awk '{ print $1 }')" || h=''
  case "$h" in
    '' | *[!0-9a-f]*) return 0 ;;
  esac
  if [ "${#h}" -eq 64 ]; then printf '%s\n' "$h"; fi
  return 0
}

# Whether the VM has a runner file: `present`, `absent`, or nothing when the VM did not answer.
asf_vm_runner_presence() {
  # shellcheck disable=SC2016 # the script runs in the VM
  limactl shell --workdir / "$ASF_VM_NAME" sh -c 'if [ -e "$1" ]; then echo present; else echo absent; fi' sh "$ASF_VM_RUNNER" 2>/dev/null |
    awk '$1 == "present" || $1 == "absent" { print $1; exit }' || true
}

# #36: the VM's runner as this checkout has it. Setup's provisioning installs vm/asf-runner; a `git
# pull` changes only the file here. When the VM's copy differs by hash, provision.sh --runner-only
# replaces it the way provisioning does (root-owned, 0755, by rename) and nothing else. Run with
# the service stopped: no step is driven while the runner changes, and a runner still running
# keeps its own file. Needs the VM running (asf_prepare says why when it is not).
asf_vm_runner_sync() {
  local want have stage log line ok i=0
  [ "$(asf_vm_status)" = Running ] || return 0
  want="$(asf_sha256 "$ASF_CORE_DIR/vm/asf-runner")"
  have="$(asf_vm_runner_hash)"
  # A VM just started may not answer at once: three tries, 2 s apart.
  while [ -z "$have" ] && [ "$i" -lt 2 ]; do
    sleep 2
    have="$(asf_vm_runner_hash)"
    i=$((i + 1))
  done
  if [ -z "$have" ]; then
    # Only a VM that answers that it has no runner (never provisioned) lets the service start; the
    # runs then fail their start checks, as before. A runner that exists but cannot be read refuses.
    if [ "$(asf_vm_runner_presence)" = absent ]; then
      asf_warn "${ASF_SLOT_TAG}the VM has no runner ($ASF_VM_RUNNER): runs will not start; run scripts/poc-setup.sh"
      return 0
    fi
    asf_die "${ASF_SLOT_TAG}cannot read the VM's runner ($ASF_VM_RUNNER) to compare it with vm/asf-runner: the service was not started; check the VM (limactl shell $ASF_VM_NAME), then scripts/poc.sh restart"
  fi
  if [ "$have" = "$want" ]; then
    asf_ok "${ASF_SLOT_TAG}VM runner matches this checkout"
    return 0
  fi
  asf_private_dir "$ASF_RUN_DIR"
  stage="$(mktemp -d "$ASF_RUN_DIR/runner.XXXXXX")"
  cp "$ASF_CORE_DIR/vm/provision.sh" "$ASF_CORE_DIR/vm/asf-runner" "$stage/"
  log="$ASF_RUN_DIR/runner-update$ASF_SLOT_SFX.log"
  ok=1
  asf_vm_provision "$stage" "$log" --runner-only "$want" || ok=0
  rm -rf "$stage"
  if [ "$ok" = 1 ]; then
    line="$(grep '^ASF-RUNNER-OK ' "$log" | tail -n 1 || true)"
    [ "${line#ASF-RUNNER-OK }" = "$want" ] || ok=0
  fi
  # What the VM holds now decides.
  if [ "$(asf_vm_runner_hash)" != "$want" ]; then
    if [ "$ok" = 1 ]; then
      asf_die "${ASF_SLOT_TAG}the VM runner was replaced but does not match vm/asf-runner (log: $log): the service was not started"
    fi
    asf_die "${ASF_SLOT_TAG}the VM runner is older than this checkout and was not replaced (log: $log): the service was not started"
  fi
  asf_ok "${ASF_SLOT_TAG}VM runner updated to this checkout's vm/asf-runner"
}

# ---- processes (when no user service is installed) ----

asf_pid_file() { printf '%s/%s.pid\n' "$ASF_RUN_DIR" "$1"; }

asf_proc_alive() { # name, command fragment it must show
  local pid
  pid="$(cat "$(asf_pid_file "$1")" 2>/dev/null || true)"
  case "$pid" in '' | *[!0-9]*) return 1 ;; esac
  kill -0 "$pid" 2>/dev/null || return 1
  # A reused PID belongs to someone else: check the command line too.
  ps -p "$pid" -o command= 2>/dev/null | grep -F -q -- "$2"
}

asf_proc_stop() { # name, command fragment
  local pid i=0
  asf_proc_alive "$1" "$2" || {
    rm -f "$(asf_pid_file "$1")"
    return 0
  }
  pid="$(cat "$(asf_pid_file "$1")")"
  kill -TERM "$pid" 2>/dev/null || true
  while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 20 ]; do
    sleep 0.5
    i=$((i + 1))
  done
  kill -KILL "$pid" 2>/dev/null || true
  rm -f "$(asf_pid_file "$1")"
}

# The service and the door start with a clean environment, so nothing from the owner's shell
# (a GITHUB_TOKEN, an ANTHROPIC_API_KEY, a proxy setting) reaches them by accident.
asf_clean_env() {
  printf '%s\n' "HOME=$HOME" "PATH=$PATH" "LANG=${LANG:-C.UTF-8}" "USER=${USER:-$(id -un)}" \
    "LOGNAME=${LOGNAME:-$(id -un)}" "TMPDIR=${TMPDIR:-/tmp}"
}

asf_service_cmd() { printf '%s\n' "$ASF_CORE_DIR/packages/service/dist/main.js"; }
asf_slack_cmd() { printf '%s\n' "$ASF_CORE_DIR/packages/slack/dist/main.js"; }

# ---- trace export (plan-v0.4 3.1 step 9) ----

# A file a secret may live in: a regular file (not a link) of ours, mode 0600 or 0400. `ls -ln`
# reads the same on macOS and Linux; macOS marks extended attributes with `@` (harmless) and an
# ACL with `+` (refused: it can grant others access).
asf_private_file_ok() {
  local mode uid
  [ -f "$1" ] && [ ! -L "$1" ] || return 1
  # shellcheck disable=SC2012 # one named file; ls -ln is the portable way to read mode and owner
  read -r mode _ uid _ < <(ls -ln "$1")
  [ "$uid" = "$(id -u)" ] || return 1
  case "$mode" in -rw------- | -rw-------@ | -r-------- | -r--------@) return 0 ;; *) return 1 ;; esac
}

# Export is on when setup saved both files; either one alone is a broken setup.
asf_otlp_state() { # prints on, off or broken
  if [ ! -e "$ASF_OTLP_ENDPOINT" ] && [ ! -e "$ASF_OTLP_HEADERS" ]; then
    printf 'off\n'
  elif asf_private_file_ok "$ASF_OTLP_ENDPOINT" && asf_private_file_ok "$ASF_OTLP_HEADERS" &&
    [ -s "$ASF_OTLP_ENDPOINT" ] && [ -s "$ASF_OTLP_HEADERS" ]; then
    printf 'on\n'
  else
    printf 'broken\n'
  fi
}

# Run by a fresh bash with the clean environment: reads the endpoint (not a secret) into the
# standard variable, names the headers file in ASF_OTLP_HEADERS_FILE, and becomes the service.
# The headers are never read here: the service reads its 0600 file (review m4).
# shellcheck disable=SC2016 # expanded by that bash, not here
ASF_OTLP_EXEC='IFS= read -r OTEL_EXPORTER_OTLP_ENDPOINT <"$1" || [ -n "$OTEL_EXPORTER_OTLP_ENDPOINT" ] || exit 1
[ -s "$2" ] || exit 1
ASF_OTLP_HEADERS_FILE=$2
export OTEL_EXPORTER_OTLP_ENDPOINT ASF_OTLP_HEADERS_FILE
shift 2
exec "$@"'

asf_exec_service() {
  local node env_lines=()
  node="$(asf_node)"
  [ -x "$node" ] || asf_die "node not found"
  while IFS= read -r l; do env_lines+=("$l"); done < <(asf_clean_env)
  umask 077
  case "$(asf_otlp_state)" in
    off) ;;
    on)
      exec env -i "${env_lines[@]}" OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf \
        /bin/bash -c "$ASF_OTLP_EXEC" asf-service "$ASF_OTLP_ENDPOINT" "$ASF_OTLP_HEADERS" \
        "$node" "$(asf_service_cmd)" --config "$ASF_SERVICE_YAML"
      ;;
    *)
      asf_die "$ASF_OTLP_ENDPOINT and $ASF_OTLP_HEADERS must both be 0600 files of yours: run scripts/poc-setup.sh --redo telemetry"
      ;;
  esac
  exec env -i "${env_lines[@]}" "$node" "$(asf_service_cmd)" --config "$ASF_SERVICE_YAML"
}

asf_exec_slack() {
  local node env_lines=()
  node="$(asf_node)"
  [ -x "$node" ] || asf_die "node not found"
  while IFS= read -r l; do env_lines+=("$l"); done < <(asf_clean_env)
  umask 077
  # AU-11: a named instance's door reads that instance's slack.yaml and token (ASF_INSTANCE).
  if [ "$ASF_INSTANCE" != default ]; then env_lines+=("ASF_INSTANCE=$ASF_INSTANCE"); fi
  exec env -i "${env_lines[@]}" "ASF_API_URL=http://127.0.0.1:$(asf_api_port)" "$node" "$(asf_slack_cmd)"
}

asf_bg_start() { # name, fragment, log, poc.sh verb
  local name=$1 frag=$2 log=$3 verb=$4 pid
  if asf_proc_alive "$name" "$frag"; then
    asf_ok "$name already running (pid $(cat "$(asf_pid_file "$name")"))"
    return 0
  fi
  asf_private_dir "$ASF_LOG_DIR"
  (umask 077 && : >>"$log")
  local inst=()
  while IFS= read -r l; do inst+=("$l"); done < <(asf_instance_args)
  nohup bash "$ASF_CORE_DIR/scripts/poc.sh" "${inst[@]+"${inst[@]}"}" "$verb" >>"$log" 2>&1 </dev/null &
  pid=$!
  printf '%s\n' "$pid" | asf_write_private "$(asf_pid_file "$name")"
  sleep 2
  if ! asf_proc_alive "$name" "$frag"; then
    tail -n 5 "$log" >&2 || true
    asf_die "$name stopped right after start (log: $log)"
  fi
  asf_ok "$name started (pid $pid, log $log)"
}

# ---- user service (plan §1: "or the installed user service") ----

asf_os() { uname -s; }

asf_unit_kind() {
  case "$(asf_os)" in
    Darwin) printf 'launchd\n' ;;
    *) printf 'systemd\n' ;;
  esac
}

asf_xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g'; }

asf_launchd_plist() { # label, verb, log
  local label=$1 verb=$2 log=$3
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$(asf_xml_escape "$ASF_CORE_DIR/scripts/poc.sh")</string>$(
    # AU-11: a named instance's agents start that instance (nothing added for `default`).
    if [ "$ASF_INSTANCE" != default ]; then printf '\n    <string>--instance</string>\n    <string>%s</string>' "$ASF_INSTANCE"; fi
  )
    <string>$verb</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(asf_xml_escape "$PATH")</string>
    <key>ASF_NODE</key><string>$(asf_xml_escape "$(asf_node)")</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>$(asf_xml_escape "$log")</string>
  <key>StandardErrorPath</key><string>$(asf_xml_escape "$log")</string>
</dict>
</plist>
EOF
}

asf_systemd_unit() { # description, verb, after
  local desc=$1 verb=$2 after=$3
  cat <<EOF
[Unit]
Description=$desc
$after

[Service]
Type=simple
Environment="PATH=$PATH"
Environment="ASF_NODE=$(asf_node)"
ExecStart=/bin/bash "$ASF_CORE_DIR/scripts/poc.sh"$(if [ "$ASF_INSTANCE" != default ]; then printf ' --instance %s' "$ASF_INSTANCE"; fi) $verb
Restart=on-failure
RestartSec=30
UMask=0077

[Install]
WantedBy=default.target
EOF
}

asf_unit_installed() { [ "$(asf_state_get user-service)" = installed ]; }

# Prints what is missing and succeeds when the service would refuse to start for want of its
# deployment: service.yaml has no top-level `deploy:` and there is no host.yaml (an OFS install takes
# its deployment from the applied tree, so it is not judged here). Quickstart round 3: a user
# service installed before the block existed restarted a refusing service every 30 s.
asf_deploy_missing() {
  local found=0 bom=$'\xEF\xBB\xBF'
  [ -f "$ASF_SERVICE_YAML" ] || return 1
  [ ! -f "$ASF_HOST_YAML" ] || return 1
  # A top-level `deploy` key, quoted or not (a BOM before the first line too); an unreadable file
  # (grep status 2) is not judged here.
  grep -Eq "^($bom)?[\"']?deploy[\"']?[[:space:]]*:" "$ASF_SERVICE_YAML" || found=$?
  [ "$found" = 1 ] || return 1
  printf '%s has no deploy block, and the service refuses to start without one (docs/quickstart.md step 4 adds it)\n' "$ASF_SERVICE_YAML"
}

asf_install_service() {
  local missing
  if missing="$(asf_deploy_missing)"; then asf_die "no user service installed: $missing; then run this again"; fi
  local kind dir uid
  kind="$(asf_unit_kind)"
  asf_private_dir "$ASF_LOG_DIR"
  if [ "$kind" = launchd ]; then
    dir="$HOME/Library/LaunchAgents"
    mkdir -p "$dir"
    asf_launchd_plist "$ASF_LAUNCHD_SERVICE" run-service "$ASF_LOG_DIR/service.log" >"$dir/$ASF_LAUNCHD_SERVICE.plist"
    asf_launchd_plist "$ASF_LAUNCHD_SLACK" run-slack "$ASF_LOG_DIR/slack.log" >"$dir/$ASF_LAUNCHD_SLACK.plist"
    asf_ok "wrote $dir/$ASF_LAUNCHD_SERVICE.plist and $ASF_LAUNCHD_SLACK.plist"
    uid="$(id -u)"
    launchctl bootout "gui/$uid/$ASF_LAUNCHD_SERVICE" >/dev/null 2>&1 || true
    if ! launchctl bootstrap "gui/$uid" "$dir/$ASF_LAUNCHD_SERVICE.plist"; then
      asf_warn "launchctl bootstrap failed: the agents are written but not loaded; use factory up"
      return 0
    fi
    launchctl bootout "gui/$uid/$ASF_LAUNCHD_SLACK" >/dev/null 2>&1 || true
    if [ -f "$ASF_SLACK_YAML" ]; then
      launchctl bootstrap "gui/$uid" "$dir/$ASF_LAUNCHD_SLACK.plist" || asf_warn "launchctl bootstrap failed"
    fi
  else
    dir="$HOME/.config/systemd/user"
    mkdir -p "$dir"
    asf_systemd_unit "Agentic software factory: service (PoC)" run-service "" >"$dir/$ASF_UNIT_SERVICE.service"
    asf_systemd_unit "Agentic software factory: Slack door (PoC)" run-slack \
      "After=$ASF_UNIT_SERVICE.service" >"$dir/$ASF_UNIT_SLACK.service"
    asf_ok "wrote $dir/$ASF_UNIT_SERVICE.service and $ASF_UNIT_SLACK.service"
    if systemctl --user daemon-reload >/dev/null 2>&1; then
      systemctl --user enable "$ASF_UNIT_SERVICE.service" >/dev/null 2>&1 || asf_warn "systemctl --user enable failed"
      if [ -f "$ASF_SLACK_YAML" ]; then
        systemctl --user enable "$ASF_UNIT_SLACK.service" >/dev/null 2>&1 || asf_warn "systemctl --user enable failed"
      fi
    else
      asf_warn "no systemd user session here: the units are written but not enabled; use factory up"
      return 0
    fi
  fi
  asf_state_set user-service installed
}

asf_uninstall_service() {
  local uid
  if [ "$(asf_unit_kind)" = launchd ]; then
    uid="$(id -u)"
    launchctl bootout "gui/$uid/$ASF_LAUNCHD_SERVICE" >/dev/null 2>&1 || true
    launchctl bootout "gui/$uid/$ASF_LAUNCHD_SLACK" >/dev/null 2>&1 || true
    rm -f "$HOME/Library/LaunchAgents/$ASF_LAUNCHD_SERVICE.plist" "$HOME/Library/LaunchAgents/$ASF_LAUNCHD_SLACK.plist"
  else
    systemctl --user disable --now "$ASF_UNIT_SERVICE.service" "$ASF_UNIT_SLACK.service" >/dev/null 2>&1 || true
    rm -f "$HOME/.config/systemd/user/$ASF_UNIT_SERVICE.service" "$HOME/.config/systemd/user/$ASF_UNIT_SLACK.service"
    systemctl --user daemon-reload >/dev/null 2>&1 || true
  fi
  rm -f "$ASF_STATE_DIR/user-service"
  asf_ok "user service removed"
}

asf_unit_start() {
  local uid
  if [ "$(asf_unit_kind)" = launchd ]; then
    uid="$(id -u)"
    launchctl kickstart "gui/$uid/$ASF_LAUNCHD_SERVICE" || asf_die "launchctl kickstart failed (run: poc.sh install-service)"
    if [ -f "$ASF_SLACK_YAML" ]; then
      launchctl kickstart "gui/$uid/$ASF_LAUNCHD_SLACK" >/dev/null 2>&1 ||
        launchctl bootstrap "gui/$uid" "$HOME/Library/LaunchAgents/$ASF_LAUNCHD_SLACK.plist" ||
        asf_warn "the Slack door did not start"
    fi
  else
    systemctl --user start "$ASF_UNIT_SERVICE.service" || asf_die "systemctl --user start failed"
    if [ -f "$ASF_SLACK_YAML" ]; then
      systemctl --user start "$ASF_UNIT_SLACK.service" || asf_warn "the Slack door did not start"
    fi
  fi
  asf_ok "user service started ($(asf_unit_kind))"
}

asf_unit_stop() {
  local uid
  if [ "$(asf_unit_kind)" = launchd ]; then
    uid="$(id -u)"
    launchctl kill TERM "gui/$uid/$ASF_LAUNCHD_SLACK" >/dev/null 2>&1 || true
    launchctl kill TERM "gui/$uid/$ASF_LAUNCHD_SERVICE" >/dev/null 2>&1 || true
  else
    systemctl --user stop "$ASF_UNIT_SLACK.service" "$ASF_UNIT_SERVICE.service" >/dev/null 2>&1 || true
  fi
}

# Ends the service at once (SIGKILL): nothing in it runs a shutdown, as in a crash.
asf_proc_kill() { # name, command fragment
  local pid
  if asf_proc_alive "$1" "$2"; then
    pid="$(cat "$(asf_pid_file "$1")")"
    kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$(asf_pid_file "$1")"
}

asf_unit_kill_service() {
  if [ "$(asf_unit_kind)" = launchd ]; then
    launchctl kill KILL "gui/$(id -u)/$ASF_LAUNCHD_SERVICE" >/dev/null 2>&1 || true
  else
    systemctl --user kill -s KILL "$ASF_UNIT_SERVICE.service" >/dev/null 2>&1 || true
  fi
}

asf_unit_stop_service() {
  if [ "$(asf_unit_kind)" = launchd ]; then
    launchctl kill TERM "gui/$(id -u)/$ASF_LAUNCHD_SERVICE" >/dev/null 2>&1 || true
  else
    systemctl --user stop "$ASF_UNIT_SERVICE.service" >/dev/null 2>&1 || true
  fi
}

# ---- commands ----

# Postgres and the VM, before the service starts. A missing VM is not fatal: the service starts
# and every run fails its start checks until the VM answers (fail closed, visible in `status`).
asf_prepare() {
  asf_private_dir "$ASF_RUN_DIR"
  asf_pg_start
  asf_ok "Postgres on $ASF_PG_SOCKET_DIR"
  if ! asf_have_lima; then
    asf_warn "Lima is not installed: no VM, so runs will not start (poc-setup.sh explains)"
  elif [ -z "$(asf_vm_status)" ]; then
    asf_warn "the VM '$ASF_VM_NAME' does not exist: run scripts/poc-setup.sh"
  else
    asf_vm_start
    asf_ok "VM '$ASF_VM_NAME' running"
  fi
  if asf_have_lima; then asf_vm_each_slot asf_vm_slot_prepare; fi
}

# Decision 93: slot k's VM is started as slot 1's is. A missing one is not fatal either: the
# service sees that slot as unreachable until setup makes it.
asf_vm_slot_prepare() {
  if [ -z "$(asf_vm_status)" ]; then
    asf_warn "the VM '$ASF_VM_NAME' (slot $ASF_VM_SLOT) does not exist: run scripts/poc-setup.sh$(asf_instance_flag) --slots $(asf_vm_slots); until then that slot is unreachable"
    return 0
  fi
  asf_vm_start
  asf_ok "VM '$ASF_VM_NAME' running (slot $ASF_VM_SLOT)"
}

# Whether the service runs now (the user service's, or the one poc.sh started).
asf_service_running() {
  if asf_unit_installed; then [ -n "$(asf_unit_active)" ]; else asf_proc_alive service "$(asf_service_cmd)"; fi
}

# What asf_update_install needs from this checkout, checked before anything is stopped.
asf_update_preflight() {
  [ -f "$(asf_pg_migrate_cmd)" ] || asf_die "node-pg-migrate not found: run pnpm install --frozen-lockfile in core/ (nothing was stopped)"
  [ -x "$(asf_node)" ] || asf_die "node not found (nothing was stopped)"
  if [ ! -f "$ASF_CORE_DIR/vm/asf-runner" ] || [ ! -f "$ASF_CORE_DIR/vm/provision.sh" ]; then
    asf_die "vm/asf-runner or vm/provision.sh is missing from $ASF_CORE_DIR (nothing was stopped)"
  fi
}

# The user service's main pid now, or nothing when it does not run.
asf_unit_pid() {
  local p
  if [ "$(asf_unit_kind)" = launchd ]; then
    p="$(launchctl print "gui/$(id -u)/$ASF_LAUNCHD_SERVICE" 2>/dev/null | awk '$1 == "pid" && $2 == "=" { print $3; exit }')"
  else
    p="$(systemctl --user show -p MainPID --value "$ASF_UNIT_SERVICE.service" 2>/dev/null)"
  fi
  case "$p" in
    '' | 0 | *[!0-9]*) return 0 ;;
  esac
  printf '%s\n' "$p"
}

# `launchctl kill` returns before the process is gone (systemd's stop waits): waits up to 20 s for
# the pid the service had before the stop to exit, so the update never runs under the old service.
# On timeout nothing is updated or started. A unit launchd has respawned meanwhile (KeepAlive, after
# a SIGKILL) has a new pid and runs its own update first, under the lock below.
asf_unit_wait_stopped() { # pid recorded before the stop
  local pid=${1:-} i=0
  [ -n "$pid" ] || return 0
  while kill -0 "$pid" 2>/dev/null; do
    [ "$i" -lt 40 ] || asf_die "the service (pid $pid) did not stop within 20 s: nothing was updated or started"
    sleep 0.5
    i=$((i + 1))
  done
}

# One update at a time per instance: a restart, the user service's own start (after a SIGKILL,
# launchd respawns run-service at once) and setup's VM step can overlap. The lock is a symlink whose
# target names the holder's pid, so it is made with its pid in one step (ln fails when it exists);
# a lock whose holder is gone is taken over. Waits up to 5 minutes.
asf_update_lock() {
  local l="$ASF_RUN_DIR/update.lock" i=0 junk=0 cur
  asf_private_dir "$ASF_RUN_DIR"
  while :; do
    if ln -sn "pid-$$" "$l" 2>/dev/null; then
      [ "$(readlink "$l" 2>/dev/null || true)" != "pid-$$" ] || break
      # $l is a folder, and ln (with no -T on macOS) put the link inside it: not a lock.
      rm -f "$l/pid-$$"
    fi
    cur="$(readlink "$l" 2>/dev/null || true)"
    case "$cur" in
      pid-[0-9]*)
        if ! kill -0 "${cur#pid-}" 2>/dev/null && [ "$(readlink "$l" 2>/dev/null || true)" = "$cur" ]; then
          rm -f "$l"
          continue
        fi
        ;;
      *)
        # Released meanwhile: try again now.
        if [ -z "$cur" ] && [ ! -e "$l" ] && [ ! -L "$l" ]; then continue; fi
        # Not one of ours (another target, a file or a folder): give it 5 s, then remove it.
        junk=$((junk + 1))
        if [ "$junk" -ge 10 ]; then rm -rf "$l"; fi
        ;;
    esac
    i=$((i + 1))
    [ "$i" -le 600 ] || asf_die "another start is updating the install (lock $l): the service was not started"
    sleep 0.5
  done
}

asf_update_unlock() { rm -f "$ASF_RUN_DIR/update.lock"; }

# #33, #36: right before the service starts, and never under a running one, the install follows
# this checkout (after `git pull`, `pnpm install`, `pnpm build`): the database's pending migrations
# are applied, and the VM's runner is replaced when it differs from vm/asf-runner. When either
# fails, the service is not started and one line says why (the lock is left to a dead pid, which
# the next start takes over).
asf_update_install() {
  asf_update_lock
  asf_pg_migrate_pending
  asf_vm_runner_sync
  # Decision 93: every slot's VM runs this checkout's runner too.
  asf_vm_each_slot asf_vm_runner_sync
  asf_update_unlock
}

asf_cmd_up() {
  [ -f "$ASF_SERVICE_YAML" ] || asf_die "$ASF_SERVICE_YAML is missing: finish scripts/poc-setup.sh$(if [ "$ASF_INSTANCE" != default ]; then printf ' --instance %s' "$ASF_INSTANCE"; fi) (it lists what is missing)"
  local missing
  if missing="$(asf_deploy_missing)"; then asf_die "$missing"; fi
  [ -f "$(asf_service_cmd)" ] || asf_die "the service is not built: run pnpm build in core/"
  asf_update_preflight
  # AU-11 (#18): another instance's port is refused by name, before anything starts.
  asf_check_ports
  if ! asf_unit_installed && ! asf_proc_alive service "$(asf_service_cmd)"; then asf_check_ports_free; fi
  asf_prepare
  # A running service keeps its schema and runner: `restart` brings both up to date.
  if ! asf_service_running; then asf_update_install; fi
  if asf_unit_installed; then
    asf_unit_start
    return 0
  fi
  asf_bg_start service "$(asf_service_cmd)" "$ASF_LOG_DIR/service.log" exec-service
  if [ -f "$ASF_SLACK_YAML" ]; then
    asf_bg_start slack "$(asf_slack_cmd)" "$ASF_LOG_DIR/slack.log" run-slack
  fi
}

asf_cmd_down() {
  if asf_unit_installed; then asf_unit_stop; fi
  asf_proc_stop slack "$(asf_slack_cmd)"
  asf_proc_stop service "$(asf_service_cmd)"
  asf_ok "service and Slack door stopped"
  if [ "${1:-}" = --all ]; then
    asf_pg_stop
    asf_ok "Postgres stopped"
    if asf_have_lima; then
      asf_vm_stop
      asf_ok "VM stopped"
      asf_vm_each_slot asf_vm_slot_stop
    fi
  fi
}

asf_vm_slot_stop() {
  asf_vm_stop
  asf_ok "${ASF_SLOT_TAG}VM stopped"
}

# plan-v0.3 §3.3: restart handling is the service's recovery sweep alone, at start-up and on each
# tick. A requeued run counts an attempt (three at most); a run whose branch moved fails closed.
# A restart mid-step is allowed on purpose (the crash check, README §5.7): the step is ended and
# requeued from its last pushed commit. #33, #36: between the stop and the start the install
# follows the checkout (asf_update_install); the runner swap is by rename, so a runner still
# running keeps its own file.
asf_cmd_restart() {
  local how=TERM old missing
  case "${1:-}" in
    '') ;;
    --kill) how=KILL ;;
    *) asf_die "restart takes only --kill" ;;
  esac
  [ -f "$ASF_SERVICE_YAML" ] || asf_die "$ASF_SERVICE_YAML is missing: finish scripts/poc-setup.sh (it lists what is missing)"
  if missing="$(asf_deploy_missing)"; then asf_die "$missing"; fi
  [ -f "$(asf_service_cmd)" ] || asf_die "the service is not built: run pnpm build in core/"
  asf_update_preflight
  if asf_unit_installed; then
    old="$(asf_unit_pid)"
    if [ "$how" = KILL ]; then asf_unit_kill_service; else asf_unit_stop_service; fi
    asf_unit_wait_stopped "$old"
    asf_ok "service stopped (SIG$how)"
    asf_prepare
    asf_update_install
    asf_unit_start
    return 0
  fi
  if [ "$how" = KILL ]; then
    asf_proc_kill service "$(asf_service_cmd)"
  else
    asf_proc_stop service "$(asf_service_cmd)"
  fi
  asf_ok "service stopped (SIG$how)"
  asf_prepare
  asf_update_install
  asf_bg_start service "$(asf_service_cmd)" "$ASF_LOG_DIR/service.log" exec-service
}

asf_cmd_status() {
  local st
  # AU-11: named only when another instance exists (a single install prints what it did before).
  if [ "$ASF_INSTANCE" != default ] || [ -d "$HOME/.config/asf/instances" ]; then
    asf_say "instance  $ASF_INSTANCE (api $(asf_api_port), mcp $(asf_mcp_port), postgres socket $ASF_PG_PORT)"
  fi
  # plan-ofs §7.2 (WP8b): only an OFS install has host.yaml (a legacy install prints what it did before).
  if [ -f "$ASF_HOST_YAML" ]; then
    asf_say "config    $ASF_SERVICE_YAML and $ASF_HOST_YAML (the applied tree's format picks one at start)"
  fi
  if asf_pg_running; then asf_say "postgres  running ($ASF_PG_SOCKET_DIR)"; else asf_say "postgres  stopped"; fi
  # #33: migrations this checkout has and the database has not run (until they are applied, the
  # service answers `schema-behind`).
  local pending
  if asf_pg_running; then
    if ! pending="$(asf_pg_pending)"; then
      asf_say "schema    unreadable (Postgres did not answer)"
    elif [ -n "$pending" ]; then
      asf_say "schema    $(asf_pg_pending_line "$pending") migrations pending: run scripts/poc.sh restart"
    else
      asf_say "schema    up to date"
    fi
  fi
  st="$(asf_vm_status)"
  asf_say "vm        ${st:-absent}"
  asf_vm_each_slot asf_vm_slot_status
  if asf_proc_alive service "$(asf_service_cmd)"; then asf_say "service   running"; else asf_say "service   not started by poc.sh"; fi
  if asf_proc_alive slack "$(asf_slack_cmd)"; then asf_say "slack     running"; else asf_say "slack     not started by poc.sh"; fi
  if asf_unit_installed; then asf_say "unit      installed ($(asf_unit_kind))"; fi
  # Autonomy review fixes (C-L3): the conflict fix needs git >= 2.38 on this host.
  local gv
  gv="$(asf_git_version)"
  if asf_git_merge_tree_ok "$gv"; then
    asf_say "git       $gv"
  else
    asf_say "git       ${gv:-missing}: the conflict fix needs git >= 2.38 (merge-tree --write-tree); conflicting pull requests go to a person until it is upgraded"
  fi
  case "$(asf_otlp_state)" in
    on) asf_say "export    on (read when the service starts; factory status shows the backlog)" ;;
    off) asf_say "export    off (no telemetry step: scripts/poc-setup.sh --redo telemetry)" ;;
    *) asf_say "export    broken: $ASF_OTLP_ENDPOINT or $ASF_OTLP_HEADERS is missing or not 0600 (scripts/poc-setup.sh --redo telemetry)" ;;
  esac
}

# Decision 93: one line per slot k >= 2: its VM's state and whether its run user has a claude
# login (the file's presence only).
asf_vm_slot_status() {
  local st login
  st="$(asf_vm_status)"
  if [ "$st" != Running ]; then
    login="claude login unknown (the VM is not running)"
  elif asf_run_user_has_login; then
    login="claude login present"
  else
    login="claude login missing: scripts/poc.sh$(asf_instance_flag) copy-login $ASF_VM_SLOT (or login $ASF_VM_SLOT)"
  fi
  asf_say "vm $ASF_VM_SLOT      ${st:-absent} ($ASF_VM_NAME), $login"
}

# Whether the VM's run user has a claude login. Only the file's presence is checked; nobody opens
# it (S0 question 3 names the login files).
asf_run_user_has_login() {
  limactl shell --workdir / "$ASF_VM_NAME" sudo test -f /home/asf-run/.claude/.credentials.json >/dev/null 2>&1
}

# ---- decision 93: the claude login of slot k (the owner runs these) ----

# Copies slot 1's claude login (.claude/.credentials.json and .claude.json) into slot k's run
# user, VM to VM in one pipe: nothing is written on this machine and nothing is printed. Both
# ends run as asf-run, never root, so a symlink a step planted in either home reaches nothing
# asf-run could not reach already, and root never writes into a home the run user controls.
asf_cmd_copy_login() { # k
  local from to
  asf_slot_arg copy-login 2 "${1:-}"
  asf_have_lima || asf_die "Lima (limactl) not found: the VM is not set up"
  from="$(asf_slot_vm_name 1)"
  to="$(asf_slot_vm_name "$1")"
  [ "$(asf_vm_status "$from")" = Running ] || asf_die "the VM '$from' (slot 1) is not running: factory up"
  [ "$(asf_vm_status "$to")" = Running ] ||
    asf_die "the VM '$to' (slot $1) is not running: factory up (scripts/poc-setup.sh$(asf_instance_flag) --slots $(asf_vm_slots) makes it when it is missing)"
  asf_in_slot 1 asf_run_user_has_login ||
    asf_die "slot 1 has no claude login to copy: sign in there first (scripts/poc.sh$(asf_instance_flag) login 1)"
  asf_say "   note: a copied login can stop working when either copy refreshes its token (refresh tokens may rotate); if slot $1's login breaks, run scripts/poc.sh$(asf_instance_flag) login $1"
  if (
    set -o pipefail
    limactl shell --workdir / "$from" sudo -u asf-run tar -C /home/asf-run -cf - .claude/.credentials.json .claude.json |
      limactl shell --workdir / "$to" sudo -u asf-run sh -c 'umask 077; exec tar -C /home/asf-run -xf - --no-same-owner'
  ) >/dev/null 2>&1; then
    asf_ok "slot 1's claude login copied to slot $1 ($to)"
  else
    asf_die "slot 1's claude login was not copied to slot $1 ($to); sign in there instead: scripts/poc.sh$(asf_instance_flag) login $1"
  fi
}

# Signs slot k's run user in to claude by hand (interactive).
asf_cmd_login() { # k
  local vm
  asf_slot_arg login 1 "${1:-}"
  asf_have_lima || asf_die "Lima (limactl) not found: the VM is not set up"
  vm="$(asf_slot_vm_name "$1")"
  [ "$(asf_vm_status "$vm")" = Running ] || asf_die "the VM '$vm' (slot $1) is not running: factory up"
  limactl shell "$vm" sudo -iu asf-run claude
}

# ---- AU-7: the VM's toolchains ----

asf_cmd_toolchain_sync() { # key=value words, each checked here and again in the VM
  local kv stage log line seen=' ' key
  asf_have_lima || asf_die "Lima (limactl) not found: the VM is not set up"
  [ "$(asf_vm_status)" = Running ] || asf_die "the VM '$ASF_VM_NAME' is not running: factory up"
  # Decision 93: every slot's VM gets the same toolchains, so each must run before any is synced.
  asf_vm_each_slot asf_vm_require_running
  if [ ! -f "$ASF_CORE_DIR/vm/toolchain.sh" ] || [ ! -f "$ASF_CORE_DIR/vm/toolchains.lock" ]; then
    asf_die "vm/toolchain.sh or vm/toolchains.lock is missing from $ASF_CORE_DIR"
  fi
  mkdir -p "$ASF_RUN_DIR"
  stage="$(mktemp -d "$ASF_RUN_DIR/toolchain.XXXXXX")"
  cp "$ASF_CORE_DIR/vm/toolchain.sh" "$ASF_CORE_DIR/vm/toolchains.lock" "$stage/"
  : >"$stage/toolchains.env"
  for kv in "$@"; do
    key=${kv%%=*}
    case $key in
      node | rust | rust_components | packages) ;;
      *)
        rm -rf "$stage"
        asf_die "toolchain-sync takes node=, rust=, rust_components= and packages= only"
        ;;
    esac
    case "$kv" in
      *=*) ;;
      *)
        rm -rf "$stage"
        asf_die "toolchain-sync: $key needs a value (key=value)"
        ;;
    esac
    case "${kv#*=}" in
      *[!A-Za-z0-9.,+-]*)
        rm -rf "$stage"
        asf_die "toolchain-sync: bad characters in $key"
        ;;
    esac
    case $seen in
      *" $key "*)
        rm -rf "$stage"
        asf_die "toolchain-sync: $key given twice"
        ;;
    esac
    seen="$seen$key "
    printf '%s\n' "$kv" >>"$stage/toolchains.env"
  done
  asf_vm_toolchain_apply "$stage"
  asf_vm_each_slot asf_vm_toolchain_apply "$stage"
  rm -rf "$stage"
}

asf_vm_require_running() {
  [ "$(asf_vm_status)" = Running ] || asf_die "the VM '$ASF_VM_NAME' (slot $ASF_VM_SLOT) is not running: factory up"
}

# Streams the staged toolchain files into the VM and applies them there as root.
asf_vm_toolchain_apply() { # stage folder
  local stage=$1 log line
  log="$ASF_RUN_DIR/toolchain-sync$ASF_SLOT_SFX.log"
  asf_say "${ASF_SLOT_TAG}syncing the VM's toolchains; log: $log"
  # No host folder is mounted: the files travel as a tar on stdin, as provisioning's do.
  # shellcheck disable=SC2016 # the script runs in the VM
  if ! tar -C "$stage" -cf - . | limactl shell --workdir / "$ASF_VM_NAME" sudo bash -c \
    'set -e; d=/var/lib/asf-toolchain-src; rm -rf "$d"; install -d -m 0700 "$d"; tar -x -f - -C "$d" --no-same-owner; exec bash "$d/toolchain.sh" apply --src "$d"' \
    >"$log" 2>&1; then
    rm -rf "$stage"
    tail -n 20 "$log" >&2
    asf_die "${ASF_SLOT_TAG}toolchain sync failed (log: $log)"
  fi
  # `|| true`: no OK line must reach the cleanup and the error below, not end the run under pipefail.
  line="$(grep '^ASF-TOOLCHAIN-OK ' "$log" | tail -n 1 || true)"
  if [ -z "$line" ]; then
    rm -rf "$stage"
    asf_die "${ASF_SLOT_TAG}toolchain sync did not finish (log: $log)"
  fi
  asf_ok "${ASF_SLOT_TAG}${line#ASF-TOOLCHAIN-OK }"
}

# AU-11: every instance, its ports and its processes (each instance's own `status` in brief).
asf_cmd_instances() {
  local n
  while IFS= read -r n; do
    (
      ASF_INSTANCE=$n
      asf_instance_paths
      if asf_proc_alive service "$(asf_service_cmd)" || { asf_unit_installed && [ -n "$(asf_unit_active)" ]; }; then
        st=running
      else
        st=stopped
      fi
      printf '%-16s api %-5s mcp %-5s postgres %-5s vm %-12s service %s\n' "$n" "$(asf_api_port)" "$(asf_mcp_port)" \
        "$ASF_PG_PORT" "$ASF_VM_NAME" "$st"
    )
  done < <(asf_instance_names)
}

asf_unit_active() { # prints something when the user service runs
  if [ "$(asf_unit_kind)" = launchd ]; then
    launchctl print "gui/$(id -u)/$ASF_LAUNCHD_SERVICE" 2>/dev/null | grep -q 'state = running' && echo running
  else
    systemctl --user is-active --quiet "$ASF_UNIT_SERVICE.service" 2>/dev/null && echo running
  fi
  return 0
}

# Refuses any word a command does not take, so nothing on the line is silently dropped (#300 review:
# `install-service --instance trial` once installed the default instance's service).
asf_no_args() { # cmd max [args...]
  local cmd=$1 max=$2
  shift 2
  [ "$#" -le "$max" ] || asf_die "$cmd does not take '${*:max+1:1}' (run scripts/poc.sh with no command for its usage)"
}

asf_poc_main() {
  set -euo pipefail
  # AU-11 (#18): `--instance <name>` (or `--instance=<name>`) picks the instance (else ASF_INSTANCE,
  # else default), before or after the command. Two different names are refused.
  local args=() name='' picked=''
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --instance)
        if [ "$#" -lt 2 ] || [ -z "$2" ]; then asf_die "--instance needs a name"; fi
        name=$2
        shift 2
        ;;
      --instance=*)
        name=${1#--instance=}
        [ -n "$name" ] || asf_die "--instance needs a name"
        shift
        ;;
      *)
        args+=("$1")
        shift
        continue
        ;;
    esac
    if [ -n "$picked" ] && [ "$picked" != "$name" ]; then
      asf_die "--instance is given twice, as '$picked' and '$name': give one"
    fi
    picked=$name
  done
  if [ -n "$picked" ]; then
    ASF_INSTANCE=$picked
    asf_instance_paths
  fi
  set -- ${args[@]+"${args[@]}"}
  export ASF_INSTANCE
  local cmd=${1:-}
  [ "$#" -gt 0 ] && shift
  case "$cmd" in
    down | restart | copy-login | login) asf_no_args "$cmd" 1 "$@" ;;
    instances | up | status | install-service | uninstall-service | run-service | exec-service | run-slack)
      asf_no_args "$cmd" 0 "$@"
      ;;
  esac
  case "$cmd" in
    instances) asf_cmd_instances ;;
    up) asf_cmd_up ;;
    down) asf_cmd_down "${1:-}" ;;
    restart) asf_cmd_restart "${1:-}" ;;
    status) asf_cmd_status ;;
    toolchain-sync) asf_cmd_toolchain_sync "$@" ;;
    copy-login) asf_cmd_copy_login "${1:-}" ;;
    login) asf_cmd_login "${1:-}" ;;
    install-service) asf_install_service ;;
    uninstall-service) asf_uninstall_service ;;
    run-service)
      # The user service waits quietly for the deploy block: one line in its log and a clean exit,
      # which launchd and systemd do not restart (KeepAlive/Restart on failure only). `factory up`
      # starts it once the block is there.
      local missing
      if missing="$(asf_deploy_missing)"; then
        printf 'asf: not starting: %s; then run factory up\n' "$missing" >&2
        exit 0
      fi
      asf_prepare
      asf_update_install
      asf_exec_service
      ;;
    exec-service) asf_exec_service ;;
    run-slack)
      [ -f "$ASF_SLACK_YAML" ] || asf_die "no $ASF_SLACK_YAML: the Slack door is not set up"
      asf_exec_slack
      ;;
    *)
      awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}" >&2
      exit 2
      ;;
  esac
}

# AU-11: the instance named by ASF_INSTANCE (default: `default`), for whoever sources this file.
asf_instance_paths

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  asf_poc_main "$@"
fi
