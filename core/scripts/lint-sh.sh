#!/usr/bin/env bash
# Runs shellcheck over every shell script the core ships. Skips with a message when shellcheck is
# not installed locally; CI installs it, so the check always runs there.
set -euo pipefail

core_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$core_dir"

if ! command -v shellcheck >/dev/null 2>&1; then
  if [ "${CI:-}" = "true" ]; then
    echo "lint-sh: shellcheck is required in CI" >&2
    exit 1
  fi
  echo "lint-sh: shellcheck not installed; skipped (CI runs it)"
  exit 0
fi

files=()
while IFS= read -r -d '' f; do files+=("$f"); done < <(
  find scripts vm -type f \( -name '*.sh' -o -name 'asf-runner' \) -print0 2>/dev/null
  # v0.6 (request ahead-v06-e2b 3): the E2B template's build script and in-VM lockdown.
  find packages/sandbox-e2b/template -type f \( -name '*.sh' -o -name 'asf-lockdown' \) -print0 2>/dev/null
  # v0.6 (request V6-6 1): the seat box's runner and its tests (deleted in v0.7 with the seat box).
  find packages/seat-box/vm -type f \( -name '*.sh' -o -name 'asf-seat-runner' \) -print0 2>/dev/null
  # v0.8 (V8-11): the install kit and the session hook (no .sh extension).
  find deploy -type f \( -name '*.sh' -o -name 'asf-session-hook' \) -print0 2>/dev/null
  # The onboard skill's scripts (request V3-4 #2): bash, with no .sh extension.
  find ../packs/core/skills/onboard/scripts -type f -print0 2>/dev/null
  # v1.x SHD (wave 3): core:shadow's fixed prep script.
  find ../packs/core/skills/shadow/scripts -type f -print0 2>/dev/null
  # v1.x CUR (wave 2): the core pack's staleness script.
  find ../packs/core/scripts -type f -name '*.sh' -print0 2>/dev/null
)

if [ "${#files[@]}" -eq 0 ]; then
  echo "lint-sh: no shell scripts found"
  exit 0
fi

shellcheck --severity=style --external-sources "${files[@]}"
echo "lint-sh: ok (${#files[@]} files)"
