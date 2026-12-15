#!/usr/bin/env bash
# A verbatim copy of core/scripts/ci-local/ci-local.sh as it was at a153254d^ (before WP7d), kept for
# ci-local.test.ts: the current `slot` must make the same gh and limactl calls. Do not edit it.
# Self-hosted GitHub Actions for this repo on the owner's Mac: one disposable Lima VM per job.
#   ci-local.sh base            build the clean base VM (asf-ci-base): Docker, the pinned runner
#   ci-local.sh slot <n> [repo] loop forever: clone the base, run ONE job (just-in-time runner), delete it
# core.yml and core-weekly.yml run every job on its label, asf-ci (docs/ci-local-runner.md).
# The VM has no host mounts: root CI jobs never see ~/.config/asf or anything else on the Mac.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
RUNNER_VERSION=2.339.0
RUNNER_SHA256=e129f0ffb318df105d5bfe077981e1e064fda500be5e9f115574f490d0e21429  # actions-runner-linux-arm64
# A system-wide node, as on GitHub's image: steps that run `sudo bash <script>` don't see setup-node's PATH.
NODE_VERSION=24.24.0
NODE_SHA256=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31  # node-v24.24.0-linux-arm64.tar.xz
log() { echo "$(date -u +%FT%TZ) $*"; }

cmd_base() {
  if limactl list -q 2>/dev/null | grep -qx asf-ci-base; then
    echo "asf-ci-base exists; delete it first (limactl delete -f asf-ci-base)" >&2; exit 1
  fi
  limactl create --name asf-ci-base --tty=false "$here/base.yaml"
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
  local slot=${1:?slot number} repo=${2:-rmadrazo97/agentic-software-factory} jit started pause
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
          -f 'labels[]=asf-ci' -f work_folder=_work --jq .encoded_jit_config 2>/dev/null) || jit=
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

case "${1:-}" in
  base) cmd_base ;;
  slot) shift; cmd_slot "$@" ;;
  *) sed -n '2,6p' "$0" >&2; exit 2 ;;
esac
