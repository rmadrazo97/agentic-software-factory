#!/bin/bash
# smoke.sh: the local VM's toolchain smoke test (AU-13, plan-autonomy; issue #5). Proves that a
# step in the Lima VM can install, lint and build a small TypeScript app with the pinned Node and
# the pnpm from the VM's corepack cache, and, when the postgres toolchain is installed, start a
# Postgres of its own on a unix socket. Run by the owner after `factory vm toolchain sync`;
# nothing in CI runs it (CI has no VM).
#
#   bash core/vm/smoke.sh [--vm <name>]     on the Mac: streams itself into the VM (default `asf`,
#                                           `asf-<instance>` for a named instance) and runs there
#
# In the VM (as root) it runs each command as the run user the way asf-runner runs a step: env -i,
# PATH=/usr/local/bin:/usr/bin:/bin, a fresh home copied from the runner's skeleton, the VM's
# network rule (it matches the run user's uid). The home and the app live in a throwaway folder;
# the run user's real home and its login are never touched. It refuses while a run-user process
# exists (a step is running), holds the runner's lock so no step starts meanwhile, and at the end
# ends every run-user process and removes everything it made. It has a 240 s budget (each command
# is ended when it runs out), so a step that waits for the runner lock (300 s) still starts. Egress
# for `pnpm install` is the VM's open egress (decision 55), as in a step.
#
# Prints `ASF-SMOKE-OK node <v> pnpm <v> postgres <v|absent>` as its last line on success.
set -euo pipefail

if [ "${1:-}" != --in-vm ]; then
  vm=asf
  while [ "$#" -gt 0 ]; do
    case $1 in
      --vm)
        vm=${2:-}
        shift 2
        ;;
      *)
        echo "usage: bash core/vm/smoke.sh [--vm <name>]" >&2
        exit 2
        ;;
    esac
  done
  [[ $vm =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]] || {
    echo "smoke: bad VM name" >&2
    exit 2
  }
  command -v limactl >/dev/null 2>&1 || {
    echo "smoke: limactl not found: run this on the Mac that hosts the factory VM" >&2
    exit 1
  }
  # bash reads the whole script before main runs (main's call is its last line), and main reads
  # nothing from stdin.
  exec limactl shell --workdir / "$vm" sudo bash -s -- --in-vm <"${BASH_SOURCE[0]}"
fi

# The test's whole budget in seconds: every command it runs as the run user ends by then.
readonly BUDGET=240

main() {
  exec </dev/null
  PATH=/usr/sbin:/usr/bin:/sbin:/bin
  export PATH LC_ALL=C
  umask 022
  # Globals (the EXIT trap runs after main returns): run_user, run_uid, run_gid, work.
  run_user=asf-run
  local skel=/usr/local/lib/asf/skel manifest=/etc/asf/toolchains lock=/run/asf-runner.lock
  local step_path=/usr/local/bin:/usr/bin:/bin
  say() { printf 'smoke: %s\n' "$*"; }
  die() {
    printf 'smoke: FAIL %s\n' "$*" >&2
    exit 1
  }

  [ "$(id -u)" -eq 0 ] || die "runs as root in the VM (bash core/vm/smoke.sh on the Mac)"
  if [ -f /etc/asf/runner.conf ]; then
    local conf_user
    conf_user=$(sed -n 's/^run_user=\([a-z][a-z0-9-]*\)$/\1/p' /etc/asf/runner.conf | head -n 1)
    [ -z "$conf_user" ] || run_user=$conf_user
  fi
  id "$run_user" >/dev/null 2>&1 || die "no run user $run_user: is this the factory VM (vm/provision.sh)?"
  [ -f "$manifest" ] || die "no $manifest: run factory vm toolchain sync"
  local node_v pnpm_v pg_v
  node_v=$(sed -n 's/^node \([0-9.]*\)$/\1/p' "$manifest" | head -n 1)
  pnpm_v=$(sed -n 's/^pnpm \([0-9.]*\)$/\1/p' "$manifest" | head -n 1)
  pg_v=$(sed -n 's/^postgres \([0-9A-Za-z.:~+-]*\)$/\1/p' "$manifest" | head -n 1)
  [ -n "$node_v" ] || die "the manifest records no node"
  [ -n "$pnpm_v" ] || die "the manifest records no pnpm: run factory vm toolchain sync with this factory version"

  exec 9>"$lock"
  flock -w 120 9 || die "the runner is busy (lock held for 2 minutes)"
  if pgrep -u "$run_user" >/dev/null 2>&1; then
    die "a step is running (run-user processes exist): run the smoke when the factory is idle"
  fi

  # The whole test has one budget, so the runner lock it holds is released well inside the
  # runner's own wait for it (LOCK_WAIT=300 s): a step queued behind the smoke still starts.
  deadline=$((SECONDS + BUDGET))
  work=$(mktemp -d /tmp/asf-smoke.XXXXXX)
  run_uid=$(id -u "$run_user")
  run_gid=$(id -g "$run_user")
  # Like the runner's kill_all and sweep: kill(-1) as the run user until none of its processes is
  # left, its SysV IPC objects, then its files in every folder the runner sweeps.
  cleanup() {
    set +e
    local i d
    for ((i = 0; i < 100; i++)); do
      # The guard stops a failed identity switch from ever running kill -1 as root.
      # shellcheck disable=SC2016 # the script runs as the run user and takes the uid as $0
      setpriv --reuid="$run_uid" --regid="$run_gid" --clear-groups /bin/bash -c \
        '[ "$EUID" = "$0" ] && [ "$UID" = "$0" ] && [ "$EUID" != 0 ] && kill -KILL -1' "$run_uid" \
        </dev/null >/dev/null 2>&1 9>&-
      pgrep -u "$run_uid" >/dev/null 2>&1 || break
      sleep 0.05
    done
    pgrep -u "$run_uid" >/dev/null 2>&1 && printf 'smoke: warning: a run-user process survived the kill\n' >&2
    setpriv --reuid="$run_uid" --regid="$run_gid" --clear-groups env -i PATH="$PATH" ipcrm --all >/dev/null 2>&1 9>&-
    rm -rf -- "$work"
    for d in /tmp /var/tmp /dev/shm /run/lock /var/crash /dev/mqueue; do
      if [ ! -d "$d" ] || [ -L "$d" ]; then continue; fi
      find "$d" -xdev -mindepth 1 -user "$run_uid" -prune -exec rm -rf -- {} + 2>/dev/null
    done
  }
  trap cleanup EXIT
  chmod 0711 "$work"
  install -d -o "$run_user" -g "$run_user" -m 0700 "$work/home" "$work/app" "$work/app/src"
  [ -d "$skel" ] || die "no skeleton at $skel"
  cp -R -P -- "$skel/." "$work/home/"
  chown -R -h "$run_user:$run_user" "$work/home"

  # as_run <command...>: as the run user, with a step's environment, in the app folder (the lock's
  # descriptor closed, as the runner closes it for a step), ended when the budget runs out.
  as_run() {
    local left=$((deadline - SECONDS))
    if [ "$left" -le 0 ]; then
      printf 'smoke: FAIL over the %ss budget\n' "$BUDGET" >&2
      return 124
    fi
    timeout -k 5 "$left" setpriv --reuid="$run_uid" --regid="$run_gid" --clear-groups --no-new-privs \
      env -i -C "$work/app" PATH="$step_path" HOME="$work/home" LANG=C.UTF-8 "$@" 9>&-
  }

  say "node: $(as_run node --version)"
  [ "$(as_run node --version)" = "v$node_v" ] || die "node is not the recorded $node_v"
  # The registry is a name that never resolves: pnpm must come from the cache, with no download.
  local got
  got=$(as_run COREPACK_NPM_REGISTRY=https://registry.invalid pnpm --version 2>&1 || true)
  [ "$got" = "$pnpm_v" ] || die "pnpm did not start from the corepack cache offline: $got"
  [ -L "$work/home/.cache/node/corepack/v1/pnpm/$pnpm_v" ] || die "the skeleton does not link pnpm $pnpm_v"
  say "pnpm $pnpm_v from the read-only corepack cache, offline"
  # shellcheck disable=SC2016 # the script runs as the run user and takes the version as $1
  if as_run /bin/sh -c 'echo x >"$(readlink -f "$HOME/.cache/node/corepack/v1/pnpm/$1")/asf-smoke"' sh "$pnpm_v" 2>/dev/null; then
    die "the run user can write into the corepack cache"
  fi

  # A small TypeScript app, as a step would hold it in its worktree.
  as_run /bin/sh -c 'cat >package.json' <<EOF
{
  "name": "asf-smoke",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@$pnpm_v",
  "scripts": { "lint": "tsc --noEmit -p .", "build": "tsc -p ." },
  "devDependencies": { "typescript": "5.9.3" }
}
EOF
  as_run /bin/sh -c 'cat >tsconfig.json' <<'EOF'
{
  "compilerOptions": {
    "strict": true, "target": "es2022", "module": "nodenext", "moduleResolution": "nodenext",
    "outDir": "dist", "rootDir": "src"
  },
  "include": ["src"]
}
EOF
  as_run /bin/sh -c 'cat >src/index.ts' <<'EOF'
export const greet = (name: string): string => `hello ${name}`;
console.log(greet('factory'));
EOF
  as_run pnpm install --reporter=append-only >"$work/install.log" 2>&1 || {
    tail -n 20 "$work/install.log" >&2
    die "pnpm install"
  }
  say "pnpm install: ok"
  as_run pnpm run lint >"$work/lint.log" 2>&1 || {
    tail -n 20 "$work/lint.log" >&2
    die "pnpm run lint"
  }
  say "pnpm run lint: ok"
  as_run pnpm run build >"$work/build.log" 2>&1 || {
    tail -n 20 "$work/build.log" >&2
    die "pnpm run build"
  }
  [ "$(as_run node dist/index.js)" = "hello factory" ] || die "the built app did not run"
  say "pnpm run build: ok (dist/index.js runs)"

  # Postgres: a server of the step's own on a unix socket in a private folder, no TCP listener.
  if [ -n "$pg_v" ]; then
    if command -v pg_lsclusters >/dev/null 2>&1 && pg_lsclusters -h 2>/dev/null | grep -q ' online '; then
      say "warning: a system Postgres cluster is online (pg_lsclusters): not one the toolchain made"
    fi
    install -d -o "$run_user" -g "$run_user" -m 0700 "$work/pg"
    as_run initdb -D "$work/pg/data" -U postgres --auth=trust --encoding=UTF8 --locale=C --no-sync \
      >"$work/initdb.log" 2>&1 || {
      tail -n 20 "$work/initdb.log" >&2
      die "initdb"
    }
    as_run pg_ctl -D "$work/pg/data" -l "$work/pg/server.log" -w -t 60 \
      -o "-c listen_addresses='' -c unix_socket_directories=$work/pg -c port=5432" start >/dev/null 2>&1 || {
      tail -n 20 "$work/pg/server.log" >&2
      die "pg_ctl start"
    }
    [ "$(as_run psql -h "$work/pg" -U postgres -d postgres -Atc 'select 6 * 7')" = 42 ] || die "psql over the socket"
    if ss -Hltne 2>/dev/null | grep -q "uid:$run_uid "; then die "the step's Postgres listens on TCP"; fi
    as_run pg_ctl -D "$work/pg/data" -m fast -w stop >/dev/null 2>&1 || die "pg_ctl stop"
    say "postgres $pg_v: a socket-only server started, answered and stopped"
  else
    say "postgres: not installed (no app declares toolchains.postgres)"
  fi
  echo "ASF-SMOKE-OK node $node_v pnpm $pnpm_v postgres ${pg_v:-absent}"
}

main "$@"
