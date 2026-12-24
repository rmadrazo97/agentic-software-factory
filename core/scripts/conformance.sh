#!/usr/bin/env bash
# The real conformance run (plan-v0.6 §10 check 2, wave D; the owner, on the KVM host):
#
#   pnpm conformance --adapter e2b --proxy envoy --config <service.yaml> --probes <probes.json>
#
# Runs, with `boundary: 'real'`:
#   1. proxyContract on EnvoyRunner with the real Envoy (`@asf/proxy`'s envoy-runner.envoy.test.ts;
#      needs root, ENVOY_BIN or `envoy` on PATH, unshare, setpriv, nft, mount);
#   2. sandboxContract and egressContract on real E2B Embed behind real Envoy, as `service.yaml`'s
#      `deploy` block configures them (`@asf/service`'s conformance.real.test.ts).
# Passes only with no failed, skipped or todo case (a skip is never a pass, inv-48). The output is
# written to core/spikes/s6/conformance-<date>.txt (commit it: §10 check 2). This is what unlocks
# V6-12 (the removal of `poc-vm`). `.github/workflows/conformance.yml` runs it on request on a
# throwaway host; that output is not the owner's pass.
#
# It cannot pass yet: EnvoyRunner refuses a plan with a model or an MCP rule (spikes T-1 and ID-1),
# so proxyContract's cases for them do not run. That is a missing feature, not a case to leave out.
set -euo pipefail

core_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$core_dir"

die() { echo "conformance: $*" >&2; exit 1; }
usage() { sed -n '4,4p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2; }

adapter='' proxy='' config='' probes='' out=''
while [ $# -gt 0 ]; do
  case $1 in
    --adapter) adapter=${2:-}; shift 2 ;;
    --proxy) proxy=${2:-}; shift 2 ;;
    --config) config=${2:-}; shift 2 ;;
    --probes) probes=${2:-}; shift 2 ;;
    --out) out=${2:-}; shift 2 ;;
    *) usage ;;
  esac
done
[ "$adapter" = e2b ] || die "--adapter must be e2b (the only adapter v0.6 delivers)"
[ "$proxy" = envoy ] || die "--proxy must be envoy (NodeProxy is the test reference, never conformance)"
[ -f "$config" ] || die "--config must name the deployment's service.yaml"
[ -f "$probes" ] || die "--probes must name the boundary probes JSON (see core/README.md, Conformance)"
[ "$(id -u)" -eq 0 ] || die "run as root (the Envoy fixture needs a mount namespace and nftables)"
[ -n "${ENVOY_BIN:-}" ] || command -v envoy >/dev/null 2>&1 || die "set ENVOY_BIN to the pinned Envoy"
out=${out:-"$core_dir/spikes/s6/conformance-$(date -u +%Y-%m-%d).txt"}
mkdir -p "$(dirname "$out")"

tmp=$(mktemp -d)
running=''
# A suite that was killed leaves its stand-in for another machine on this host. When this script is
# ended half way, the suite is stopped first: one that goes on would set it all up again.
# shellcheck disable=SC2317,SC2329 # the trap runs it
finish() {
  trap '' INT TERM HUP
  if [ -n "$running" ]; then
    kill -TERM -- "-$running" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 -- "-$running" 2>/dev/null || break
      sleep 1
    done
    kill -KILL -- "-$running" 2>/dev/null || true
  fi
  rm -rf "$tmp"
  "$core_dir/scripts/conformance-host/outside-clean.sh"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# One vitest run; its JSON report is checked for failed, skipped and todo cases, and its exit code
# too: a hook that fails after the last case is in no count.
suite() {
  local name=$1 project=$2 file=$3 code=0
  shift 3
  echo "== $name"
  env "$@" pnpm exec vitest run --config vitest.workspace.ts --project "$project" "$file" \
    --reporter=verbose --reporter=json --outputFile.json="$tmp/$name.json" || code=$?
  # shellcheck disable=SC2016 # JavaScript, not shell: nothing in it is for the shell to expand.
  node -e '
    const r = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    const bad = r.numFailedTests + r.numPendingTests + r.numTodoTests;
    const cases = r.testResults.flatMap((f) => f.assertionResults);
    const name = (t) => t.fullName ?? t.title;
    for (const t of cases) if (t.status === "failed") console.log(`FAILED   ${name(t)}`);
    for (const t of cases) if (t.status !== "failed" && t.status !== "passed") console.log(`NOT RUN  ${name(t)}`);
    console.log(`${process.argv[2]}: ${r.numPassedTests} passed, ${r.numFailedTests} failed, ${r.numPendingTests} skipped, ${r.numTodoTests} todo`);
    process.exit(bad === 0 && r.numPassedTests > 0 ? 0 : 1);
  ' "$tmp/$name.json" "$name" || return 1
  if [ "$code" -ne 0 ]; then
    echo "FAILED   $name: vitest ended with exit code $code (a hook, or an error outside a case)"
    return 1
  fi
}

both() {
  echo "conformance: e2b + envoy, $(date -u +%Y-%m-%dT%H:%M:%SZ), $(git -C "$core_dir" rev-parse HEAD 2>/dev/null || echo unknown)"
  status=0
  suite proxy @asf/proxy packages/proxy/src/envoy-runner.envoy.test.ts "ENVOY_BIN=${ENVOY_BIN:-}" || status=1
  suite sandbox-egress @asf/service packages/service/src/conformance.real.test.ts \
    "ASF_CONFORMANCE_CONFIG=$config" "ASF_CONFORMANCE_PROBES=$probes" || status=1
  if [ "$status" -eq 0 ]; then echo "conformance: PASSED (no failed or skipped case)"; else echo "conformance: FAILED"; fi
  return "$status"
}
# In a process group of its own (`set -m`), so that all of it can be stopped.
set -m
{ both 2>&1 | tee "$out"; } </dev/null &
running=$!
set +m
code=0
wait "$running" || code=$?
running=''
exit "$code"
