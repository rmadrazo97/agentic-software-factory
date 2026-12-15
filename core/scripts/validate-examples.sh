#!/usr/bin/env bash
# CI step "factory validate over the spec examples" (plan-ofs WP8c). Runs the built CLI's `validate`
# on each OFS example under docs/factory-as-code/examples and checks its verdict:
# - hello-world and startup must be valid (exit 0). A refusal fails this step.
# - multi-app shows what profile 1 refuses, so it must be refused (exit 1).
# - pack is an add-on pack's folder, not a control repo. No CLI command validates it; its refusals
#   are checked by packages/factory/src/examples.test.ts.
# The exact findings are asserted by that test; this step proves the shipped CLI agrees.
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
  case "$name" in
    hello-world | startup) want=0 ;;
    multi-app) want=1 ;;
    pack)
      echo "validate-examples: pack: an add-on pack folder; checked by @asf/factory examples.test.ts"
      continue
      ;;
    *)
      echo "validate-examples: $name: no expected verdict; add it to this script" >&2
      failed=1
      continue
      ;;
  esac
  set +e
  node "$cli" validate "$dir"
  code=$?
  set -e
  case "$code" in
    0) verdict=valid ;;
    1) verdict=refused ;;
    *) verdict="error (exit $code)" ;;
  esac
  if [ "$code" -eq "$want" ]; then
    echo "validate-examples: $name: $verdict, as expected"
  else
    echo "validate-examples: $name: $verdict, expected exit $want" >&2
    failed=1
  fi
done
exit "$failed"
