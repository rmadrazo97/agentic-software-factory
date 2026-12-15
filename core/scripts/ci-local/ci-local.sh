#!/usr/bin/env bash
# Self-hosted GitHub Actions for this repo on the owner's Mac: one disposable Lima VM per job.
#   ci-local.sh base            build the clean base VM (asf-ci-base): Docker, the pinned runner
#   ci-local.sh slot <n> [repo] loop forever: clone the base, run ONE job (just-in-time runner), delete it
#   ci-local.sh apply           make the Mac match runners.yaml: the base VM, one launchd agent per slot
#   ci-local.sh check           report drift from runners.yaml; exit 1 on any (plan-ofs §7.7)
#   ci-local.sh stamp-base      record that the existing asf-ci-base was built from runners.yaml's pins
# core.yml and core-weekly.yml run every job on its label, asf-ci (docs/ci-local-runner.md).
# The VM has no host mounts: root CI jobs never see ~/.config/asf or anything else on the Mac.
# runners.yaml holds the slot numbers, labels, runner and node pins and the base VM's size (plan-ofs
# §7.1 row 2); base, apply, check and stamp-base read it with node (runners.mjs). `slot`, which the
# launchd agents run, reads neither: it needs only limactl and gh, as before. The user name and paths
# come from the environment: HOME, LIMA_HOME, ASF_CI_AGENTS_DIR (default ~/Library/LaunchAgents) and
# ASF_CI_CHECKOUT (default ~/asf: the checkout whose script the agents run).
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
runners="$here/runners.yaml"
rn() { node "$here/runners.mjs" "$@"; }
log() { echo "$(date -u +%FT%TZ) $*"; }

# runners.yaml, for every command but `slot`: the pins (the sha256 of actions-runner-linux-arm64 and
# node-v<version>-linux-arm64.tar.xz; a system-wide node, as on GitHub's image: steps that run
# `sudo bash <script>` don't see setup-node's PATH).
load_runners() {
  local env_out k v
  # Paths, here and not at the top: `slot` needs none of them (nor HOME).
  lima_home=${LIMA_HOME:-$HOME/.lima}
  agents=${ASF_CI_AGENTS_DIR:-$HOME/Library/LaunchAgents}
  checkout=${ASF_CI_CHECKOUT:-$HOME/asf}
  stamp="$lima_home/asf-ci-base/asf-ci-pins"
  command -v node >/dev/null || { echo "ci-local.sh needs node on PATH (it reads runners.yaml with runners.mjs)" >&2; exit 2; }
  env_out=$(rn env "$runners") || { echo "runners.yaml is refused" >&2; exit 2; }
  while IFS='=' read -r k v; do
    case $k in
      SLOTS) SLOTS=$v ;;
      RUNNER_VERSION) RUNNER_VERSION=$v ;;
      RUNNER_SHA256) RUNNER_SHA256=$v ;;
      NODE_VERSION) NODE_VERSION=$v ;;
      NODE_SHA256) NODE_SHA256=$v ;;
    esac
  done <<< "$env_out"
}

cmd_base() {
  if limactl list -q 2>/dev/null | grep -Fqx asf-ci-base; then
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
  # The labels this slot registers: its launchd agent's (rendered from runners.yaml), else asf-ci.
  # No runners.yaml read here: an agent restarted on a newer checkout runs exactly as before.
  IFS=',' read -r -a slot_labels <<< "${ASF_CI_LABELS:-asf-ci}"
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
    --agents-dir "$agents" --stamp "$stamp" --checkout "$checkout" --home "$HOME" || rc=$?
  rm -rf "$tmp"
  return "$rc"
}

# The agents run the script of $checkout (~/asf): apply from another checkout would point them at it.
same_checkout() {
  local want
  want=$(cd "$checkout/core/scripts/ci-local" 2>/dev/null && pwd -P) || want=
  if [ "$want" != "$(cd "$here" && pwd -P)" ]; then
    echo "ci-local.sh $1 runs from $here, but the agents run $checkout/core/scripts/ci-local/ci-local.sh;" \
      "run it from that checkout (or set ASF_CI_CHECKOUT)" >&2
    exit 2
  fi
}

# Is `label` loaded now? (`launchctl list <label>` exits 0 only for a loaded job.)
is_loaded() { launchctl list "$1" >/dev/null 2>&1; }

# Unloads `label` and waits (up to 30 s) until launchd no longer lists it.
unload() {
  local i
  launchctl bootout "gui/$uid/$1" 2>/dev/null || true
  for ((i = 0; i < 30; i++)); do is_loaded "$1" || return 0; sleep 1; done
  echo "$1 is still loaded 30 s after bootout" >&2
  return 1
}

# Loads `plist`, retrying a few times (launchd can refuse while the old job is still going away).
load() {
  local i
  for ((i = 0; i < 5; i++)); do
    launchctl bootstrap "gui/$uid" "$1" 2>/dev/null && return 0
    sleep 2
  done
  echo "launchctl bootstrap $1 failed 5 times" >&2
  return 1
}

# Records that the existing asf-ci-base was built from runners.yaml's pins and size, without
# rebuilding it (the owner's word for it: use it only when that is true). Avoids a CI outage on the
# first apply after runners.yaml lands.
cmd_stamp_base() {
  load_runners
  same_checkout stamp-base
  local vms
  vms=$(limactl list -q 2>/dev/null) || vms=
  grep -Fqx asf-ci-base <<< "$vms" || { echo "asf-ci-base does not exist; run apply" >&2; exit 1; }
  rn stamp "$runners" > "$stamp"
  log "asf-ci-base stamped with runners.yaml's pins"
}

# Makes the Mac match runners.yaml, then checks. Slots are stopped (their VMs deleted by the slot's
# own trap) before the base is rebuilt, since every job VM is a clone of it.
cmd_apply() {
  local tmp n label plist f vm
  load_runners
  same_checkout apply
  uid=$(id -u)
  tmp=$(mktemp -d)
  mkdir -p "$agents" "$HOME/.local/share/asf-ci"
  snapshot "$tmp"
  if ! grep -Fqx asf-ci-base "$tmp/lima-list" || [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$(rn stamp "$runners")" ]; then
    log "apply: (re)building asf-ci-base from runners.yaml (or stamp the existing one: ci-local.sh stamp-base)"
    while read -r label; do [ -n "$label" ] && unload "$label"; done < <(rn slot-labels "$tmp/launchctl-list")
    drop_vm asf-ci-base
    cmd_base
    snapshot "$tmp"
  fi
  for n in $SLOTS; do
    label="com.asf.ci-slot-$n"
    plist="$agents/$label.plist"
    rn plist "$runners" "$n" "$checkout" "$HOME" > "$tmp/$label.plist"
    if [ -f "$plist" ] && rn same-agent "$runners" "$n" "$plist" "$checkout" "$HOME" && is_loaded "$label"; then
      continue
    fi
    if is_loaded "$label"; then unload "$label"; fi
    mv "$tmp/$label.plist" "$plist"
    load "$plist"
    log "apply: $label loaded"
  done
  # Slots runners.yaml no longer has (com.asf.ci-slot-<digits> only): unloaded, agent files removed,
  # and their job VMs, left behind when a slot could not clean up after itself, deleted.
  while read -r label; do
    [ -n "$label" ] || continue
    unload "$label"
    log "apply: $label unloaded"
  done < <(rn extra-labels "$runners" "$tmp/launchctl-list")
  while read -r vm; do
    [ -n "$vm" ] || continue
    drop_vm "$vm"
    log "apply: $vm deleted (its slot is not in runners.yaml)"
  done < <(rn stray-vms "$runners" "$tmp/lima-list")
  while read -r f; do
    [ -n "$f" ] || continue
    rm -f "$agents/$f"
  done < <(rn extra-plists "$runners" "$agents")
  rm -rf "$tmp"
  cmd_check
}

case "${1:-}" in
  base) load_runners; cmd_base ;;
  slot) shift; cmd_slot "$@" ;;
  apply) cmd_apply ;;
  check) load_runners; cmd_check ;;
  stamp-base) cmd_stamp_base ;;
  *) sed -n '2,9p' "$0" >&2; exit 2 ;;
esac
