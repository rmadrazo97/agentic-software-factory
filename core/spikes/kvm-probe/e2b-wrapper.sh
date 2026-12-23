#!/usr/bin/env bash
# Probe only: `e2b` for the unmodified template/build.sh. The pinned CLI has no `template build`, so
# with PROBE_CLI=translate the call becomes `template create <name>`; with PROBE_FROM=resolve the
# Dockerfile build.sh wrote (in its own temp folder) also gets its ARGs written out, because the
# CLI's parser does not expand them in FROM. PROBE_UID gives the run user another uid: E2B's build
# has already made its own user 1000 when the Dockerfile's steps run.
set -euo pipefail
real=(node "${E2B_CLI_DIR:?}/node_modules/@e2b/cli/dist/index.js")
if [ "${PROBE_CLI:-}" != translate ] || [ "${1:-} ${2:-}" != 'template build' ]; then exec "${real[@]}" "$@"; fi
shift 2
path='' file='' name=''
while [ $# -gt 0 ]; do
  case $1 in --path) path=$2 ;; --dockerfile) file=$2 ;; --name) name=$2 ;; *) exit 2 ;; esac
  shift 2
done
if [ "${PROBE_FROM:-}" = resolve ]; then
  f="$path/$file"
  base=$(sed -n 's/^ARG BASE=//p' "$f")
  ver=$(sed -n 's/^ARG HARNESS_VERSION=//p' "$f")
  sed -i -e "s|\${BASE}|$base|g" -e "s|\${HARNESS_VERSION}|$ver|g" -e '/^ARG /d' "$f"
fi
cd "$path"
if [ -n "${PROBE_UID:-}" ]; then sed -i "s/--uid 1000 asf/--uid $PROBE_UID asf/" "$path/$file"; fi
exec "${real[@]}" template create "$name" --path "$path" --dockerfile "$file"
