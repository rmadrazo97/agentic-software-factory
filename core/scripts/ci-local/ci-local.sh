#!/usr/bin/env bash
# Self-hosted GitHub Actions for this repo on the owner's Mac: one disposable Lima VM per job.
#   ci-local.sh base            build the clean base VM (asf-ci-base): Docker, the pinned runner
#   ci-local.sh slot <n> [repo] loop forever: clone the base, run ONE job (just-in-time runner), delete it
#   ci-local.sh apply           make the Mac match runners.yaml: the base VM, one launchd agent per slot
#   ci-local.sh check           report drift from runners.yaml; exit 1 on any (plan-ofs §7.7)
# core.yml and core-weekly.yml run every job on its label, asf-ci (docs/ci-local-runner.md).
# The VM has no host mounts: root CI jobs never see ~/.config/asf or anything else on the Mac.
# runners.yaml holds the slot count, labels, runner and node pins and the base VM's size (plan-ofs
# §7.1 row 2). The user name and paths come from the environment: HOME, LIMA_HOME, and
# ASF_CI_AGENTS_DIR (default ~/Library/LaunchAgents).
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
runners="$here/runners.yaml"
rn() { node "$here/runners.mjs" "$@"; }
# The pins (keep them as the sha256 of actions-runner-linux-arm64 and node-v<version>-linux-arm64.tar.xz).
# A system-wide node, as on GitHub's image: steps that run `sudo bash <script>` don't see setup-node's PATH.
command -v node >/dev/null || { echo "ci-local.sh needs node on PATH (it reads runners.yaml with runners.mjs)" >&2; exit 2; }
env_out=$(rn env "$runners") || { echo "runners.yaml is refused" >&2; exit 2; }
while IFS='=' read -r k v; do
  case $k in
    SLOTS) SLOTS=$v ;;
    LABELS) LABELS=$v ;;
    RUNNER_VERSION) RUNNER_VERSION=$v ;;
    RUNNER_SHA256) RUNNER_SHA256=$v ;;
    NODE_VERSION) NODE_VERSION=$v ;;
    NODE_SHA256) NODE_SHA256=$v ;;
  esac
done <<< "$env_out"
lima_home=${LIMA_HOME:-$HOME/.lima}
agents=${ASF_CI_AGENTS_DIR:-$HOME/Library/LaunchAgents}
stamp="$lima_home/asf-ci-base/asf-ci-pins"
# The slot agents run with this node's folder first on PATH (runners.mjs needs node).
node_dir=$(dirname "$(command -v node)")
log() { echo "$(date -u +%FT%TZ) $*"; }

cmd_base() {
  if limactl list -q 2>/dev/null | grep -qx asf-ci-base; then
    echo "asf-ci-base exists; delete it first (limactl delete -f asf-ci-base)" >&2; exit 1
  fi
  local tmp
  tmp=$(mktemp -d)
  rn base-yaml "$runners" "$here/base.yaml" > "$tmp/asf-ci-base.yaml"
  limactl create --name asf-ci-base --tty=false "$tmp/asf-ci-base.yaml"
  rm -rf "$tmp"
  limactl start --tty=false --timeout 30m asf-ci-base
  if limactl shell --workdir / asf-ci-base -- test -e /Users; then
    echo "asf-ci-base sees a host mount; refusing" >&2; exit 1
  fi
  # shellcheck disable=SC2016 # expanded inside the VM
  limactl shell --workdir / asf-ci-base -- bash -c '
    set -euo pipefail
    sudo mkdir -p /opt/actions-runner && sudo chown "$(id -u):$(id -g)" /opt/actions-runner && cd /opt/actions-runner
    curl -fsSL -o r.tgz "https://github.com/actions/runner/releases/download/v$1/actions-runner-linux-arm64-$1.tar.gz"
    echo "$2  r.tgz" | sha256sum -c - && tar xzf r.tgz && rm r.tgz
    sudo DEBIAN_FRONTEND=noninteractive ./bin/installdependencies.sh >/dev/null
    sudo usermod -aG docker "$(id -un)"
    cd /tmp && curl -fsSL -o node.tar.xz "https://nodejs.org/dist/v$3/node-v$3-linux-arm64.tar.xz"
    echo "$4  node.tar.xz" | sha256sum -c -
    # --no-same-owner: as root, tar keeps the archive uid on /usr/local/lib, and the asf-runner
    # secure_chain (every parent of /usr/local/lib/asf/skel root-owned) would then refuse.
    sudo tar -xJf node.tar.xz -C /usr/local --strip-components=1 --no-same-owner --exclude CHANGELOG.md --exclude LICENSE --exclude README.md
    rm node.tar.xz' _ "$RUNNER_VERSION" "$RUNNER_SHA256" "$NODE_VERSION" "$NODE_SHA256"
  limactl stop asf-ci-base
  pkill -9 -f "hostagent --pidfile [^ ]*/\.lima/asf-ci-base/ha\.pid" 2>/dev/null || true
  # What the base was built from: `check` compares it with runners.yaml.
  rn stamp "$runners" > "$stamp"
  log "asf-ci-base ready"
}

# Delete a slot VM and its host agent. With the guest agent stopped (below), `limactl delete -f` can
# leave the VM's hostagent process behind, spinning at ~90% CPU (11 of them starved the Mac and timed
# out CI tests on 2026-12-10), so it is killed by its own pidfile path.
drop_vm() {
  limactl delete -f "$1" >/dev/null 2>&1 || true
  pkill -9 -f "hostagent --pidfile [^ ]*/\.lima/$1/ha\.pid" 2>/dev/null || true
}

cmd_slot() {
  local slot=${1:?slot number} repo=${2:-rmadrazo97/agentic-software-factory} jit started pause l
  local -a label_args=()
  # The labels this slot registers: its launchd agent's (rendered from runners.yaml), else the file's.
  IFS=',' read -r -a slot_labels <<< "${ASF_CI_LABELS:-$LABELS}"
  for l in "${slot_labels[@]}"; do label_args+=(-f "labels[]=$l"); done
  name=
  # Stopping the slot deletes its VM; GitHub drops the unused just-in-time runner by itself.
  trap '[ -n "$name" ] && drop_vm "$name"; exit 0' INT TERM
  while :; do
    name="asf-ci-$slot-$(date +%s)"
    for old in $(limactl list -q 2>/dev/null | grep "^asf-ci-$slot-"); do drop_vm "$old"; done
    if ! limactl clone --tty=false asf-ci-base "$name" >/dev/null 2>&1 || ! limactl start --tty=false "$name" >/dev/null 2>&1; then
      log "slot$slot: could not start $name; retry in 60s"; drop_vm "$name"; sleep 60; continue
    fi
    jit=$(gh api -X POST "repos/$repo/actions/runners/generate-jitconfig" -f name="$name" -F runner_group_id=1 \
          "${label_args[@]}" -f work_folder=_work --jq .encoded_jit_config 2>/dev/null) || jit=
    if [ -z "$jit" ]; then
      log "slot$slot: no runner config from GitHub; retry in 60s"; drop_vm "$name"; sleep 60; continue
    fi
    # Lima's guest agent steps the clock back ~100 ms every 20-60 s on vz (its SyncTime), which makes
    # wall-clock-sensitive tests flaky; chrony keeps time instead. Port forwarding is off, so nothing
    # else needs the agent, and `limactl shell` (ssh) keeps working.
    limactl shell --workdir / "$name" -- sudo systemctl stop lima-guestagent >/dev/null 2>&1 || true
    log "slot$slot: $name waiting for a job"
    # The one-shot config goes in on stdin: never on the Mac's command line or in a file. Inside the
    # disposable VM it is run.sh's argument (single use, gone with the VM).
    started=$SECONDS
    # shellcheck disable=SC2016 # expanded inside the VM
    printf '%s\n' "$jit" | limactl shell --workdir / "$name" -- bash -c 'read -r j; cd /opt/actions-runner && exec ./run.sh --jitconfig "$j"' \
      | grep --line-buffered -E "Running job|completed with result" || true
    jit=
    if [ $((SECONDS - started)) -lt 30 ]; then
      log "slot$slot: the runner exited within 30s (retired runner version? GitHub down?); pausing 5 min"; pause=300
    else pause=0; fi
    log "slot$slot: $name done; deleting"
    drop_vm "$name"
    sleep "$pause" & wait $!
  done
}

# `launchctl list` and `limactl list -q` into files, for runners.mjs (it reads no live state itself).
snapshot() {
  launchctl list > "$1/launchctl-list"
  limactl list -q > "$1/lima-list" 2>/dev/null || : > "$1/lima-list"
}

cmd_check() {
  local tmp rc=0
  tmp=$(mktemp -d)
  snapshot "$tmp"
  rn check "$runners" --launchctl-list "$tmp/launchctl-list" --lima-list "$tmp/lima-list" \
    --agents-dir "$agents" --stamp "$stamp" --script "$here/ci-local.sh" --home "$HOME" --node-dir "$node_dir" || rc=$?
  rm -rf "$tmp"
  return "$rc"
}

# Makes the Mac match runners.yaml, then checks. Slots are stopped (their VMs deleted by the slot's
# own trap) before the base is rebuilt, since every job VM is a clone of it.
cmd_apply() {
  local tmp uid n label plist f k loaded
  uid=$(id -u)
  tmp=$(mktemp -d)
  mkdir -p "$agents"
  snapshot "$tmp"
  if ! grep -qx asf-ci-base "$tmp/lima-list" || [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$(rn stamp "$runners")" ]; then
    log "apply: (re)building asf-ci-base from runners.yaml"
    while read -r label; do launchctl bootout "gui/$uid/$label" 2>/dev/null || true; done < <(rn slot-labels "$tmp/launchctl-list")
    drop_vm asf-ci-base
    cmd_base
    snapshot "$tmp"
  fi
  # Read once into a variable: `grep -q` on a pipe would end it early (a pipefail failure).
  loaded=$(rn slot-labels "$tmp/launchctl-list")
  for ((n = 1; n <= SLOTS; n++)); do
    label="com.asf.ci-slot-$n"
    plist="$agents/$label.plist"
    rn plist "$runners" "$n" "$here/ci-local.sh" "$HOME" "$node_dir" > "$tmp/$label.plist"
    if [ -f "$plist" ] && cmp -s "$tmp/$label.plist" "$plist" && grep -qx "$label" <<< "$loaded"; then
      continue
    fi
    if grep -qx "$label" <<< "$loaded"; then launchctl bootout "gui/$uid/$label" 2>/dev/null || true; fi
    mv "$tmp/$label.plist" "$plist"
    launchctl bootstrap "gui/$uid" "$plist"
    log "apply: $label loaded"
  done
  # Slots runners.yaml no longer has: unloaded, their agent files removed.
  while read -r label; do
    [ -n "$label" ] || continue
    k=${label#com.asf.ci-slot-}
    case $k in ''|*[!0-9]*) ;; *) [ "$k" -ge 1 ] && [ "$k" -le "$SLOTS" ] && continue ;; esac
    launchctl bootout "gui/$uid/$label" 2>/dev/null || true
    log "apply: $label unloaded"
  done <<< "$loaded"
  # Job VMs of those slots, left behind when an unloaded slot could not clean up after itself.
  while read -r k; do
    [ -n "$k" ] || continue
    drop_vm "$k"
    log "apply: $k deleted (its slot is not in runners.yaml)"
  done < <(rn stray-vms "$runners" "$tmp/lima-list")
  for f in "$agents"/com.asf.ci-slot-*.plist; do
    [ -e "$f" ] || continue
    k=$(basename "$f" .plist); k=${k#com.asf.ci-slot-}
    case $k in ''|*[!0-9]*) ;; *) [ "$k" -ge 1 ] && [ "$k" -le "$SLOTS" ] && continue ;; esac
    rm -f "$f"
  done
  rm -rf "$tmp"
  cmd_check
}

case "${1:-}" in
  base) cmd_base ;;
  slot) shift; cmd_slot "$@" ;;
  apply) cmd_apply ;;
  check) cmd_check ;;
  *) sed -n '2,8p' "$0" >&2; exit 2 ;;
esac
