#!/usr/bin/env bash
# Builds the e2b adapter's step template on the KVM host (manual step, plan-v0.6 §11) and tells
# the operator which build to pin. Needs the E2B CLI pointed at E2B Embed (spike RT-1a/RT-1b) and
# a base image pinned by digest:
#   ASF_TEMPLATE_BASE=debian:bookworm-slim@sha256:<digest> ./build.sh
set -euo pipefail

base="${ASF_TEMPLATE_BASE:-}"
case "$base" in
  *@sha256:*) ;;
  *)
    echo "build.sh: set ASF_TEMPLATE_BASE to a base image pinned by digest (name@sha256:...)" >&2
    exit 2
    ;;
esac
if ! command -v e2b >/dev/null 2>&1; then
  echo "build.sh: the e2b CLI is not installed" >&2
  exit 2
fi

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$here/asf-lockdown" "$work/asf-lockdown"
sed "s|^ARG BASE=.*|ARG BASE=${base}|" "$here/Dockerfile" >"$work/Dockerfile"

e2b template build --path "$work" --dockerfile Dockerfile --name asf-step

echo
echo "Pin the template ID and the build ID printed above in deployment config:"
echo "  sandbox.templateDigest: <build ID>"
