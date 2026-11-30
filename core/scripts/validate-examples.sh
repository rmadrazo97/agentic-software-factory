#!/usr/bin/env bash
# CI step "factory validate over the spec examples" (plan §15). Runs the built CLI's `validate`
# on every example under docs/factory-as-code/examples. Whether each example is accepted or
# refused is asserted by WP-2's tests; this step proves the shipped CLI runs the same code to a
# verdict on each one. Exit 0 = valid, 1 = refused with findings; anything else is a failure.
set -euo pipefail

core_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
examples="$core_dir/../docs/factory-as-code/examples"
cli="$core_dir/packages/cli/dist/bin.js"

if [ ! -f "$cli" ]; then
  echo "validate-examples: $cli not built yet; skipped"
  exit 0
fi

failed=0
for dir in "$examples"/*/; do
  name="$(basename "$dir")"
  set +e
  node "$cli" validate "$dir"
  code=$?
  set -e
  case "$code" in
    0) echo "validate-examples: $name: valid" ;;
    1) echo "validate-examples: $name: refused (findings above)" ;;
    *) echo "validate-examples: $name: error (exit $code)" >&2; failed=1 ;;
  esac
done
exit "$failed"
