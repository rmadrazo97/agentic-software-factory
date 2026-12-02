#!/usr/bin/env bash
# core:shadow's fixed prep script (plan v1.x SHD; docs/shadowing "Redaction is a step, not a prompt").
# The person runs it on their own machine, at a terminal, before and after the drafting session:
#
#   prep.sh prep   --sheet <block> --consent <record> --manifest <take> --take <new folder> [--repo <dir>]
#   prep.sh bundle --sheet <block> --consent <record> --take <folder> [--repo <dir>] [--control-repo <dir>]
#   prep.sh check  --take <folder> <draft files...>
#   prep.sh clean  <folder> --merged | --withdrawn
#
# It only orders the factory CLI's local `shadow` steps (`factory shadow ...`): the consent gate, the
# scan with the built-in mask, the take folder outside the repo, the draft's self-test, the local
# hidden-text check and the deletion. Session and text only until the speech-to-text and frame OCR
# spikes pass. It reaches no service, forge or model, and it starts nothing without a person (SHD-3).
set -euo pipefail

usage() {
  sed -n '5,8p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

# SHD-3: a person at a terminal starts it, never a pipe, a scheduler or an agent's tool.
if [ ! -t 0 ] || [ ! -t 1 ]; then
  echo "prep.sh: needs a person at a terminal" >&2
  exit 2
fi

if ! command -v factory >/dev/null 2>&1; then
  echo "prep.sh: the factory command line is not installed" >&2
  exit 2
fi

case "${1:-}" in
  prep | bundle | check | clean) ;;
  *) usage ;;
esac

exec factory shadow "$@"
