#!/usr/bin/env bash
# v1.x CUR (plan-v1.x §4 "CUR"; context "How context learns"): the staleness count, for a person.
# For each certified context file (AGENTS.md anywhere, Markdown under a context/ folder) at the given
# commit (default HEAD), prints how many commits the branch moved since the file last changed, then
# the path, tab-separated. The factory's scheduled curator computes the same number from its own
# mirror (service `context/stale.ts`); this script lets a person check it in their own checkout.
#
#   bash staleness.sh [commit]        run inside the repository
#
# Read only: it runs `git ls-tree`, `git log` and `git rev-list`, and writes nothing.
set -euo pipefail

commit="${1:-HEAD}"
if ! git rev-parse --verify --quiet "${commit}^{commit}" >/dev/null; then
  echo "staleness: not a commit: ${commit}" >&2
  exit 2
fi
head="$(git rev-parse "${commit}^{commit}")"

git ls-tree -r -z --name-only "${head}" | while IFS= read -r -d '' path; do
  case "${path}" in
    AGENTS.md | */AGENTS.md) ;;
    context/*.md | */context/*.md) ;;
    *) continue ;;
  esac
  # A tracked name is a literal path, never pathspec magic (`:(glob)**` would widen the match).
  last="$(git --literal-pathspecs log -1 --format=%H "${head}" -- "${path}")"
  [ -n "${last}" ] || continue
  behind="$(git rev-list --count "${last}..${head}")"
  printf '%s\t%s\n' "${behind}" "${path}"
done
