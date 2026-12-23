#!/usr/bin/env bash
# Builds the e2b adapter's step template on the KVM host (manual step, plan-v0.6 §11, plan-v0.7
# 3.5) and tells the operator which build and which harness digest to pin. Needs the E2B CLI
# pointed at E2B Embed (spike RT-1a/RT-1b), a base image pinned by digest, and the harness binary
# for the Runner's pinned version, downloaded by hand with the SHA-256 its release publishes:
#   ASF_TEMPLATE_BASE=debian:bookworm-slim@sha256:<digest> \
#   ASF_HARNESS_VERSION=<x.y.z> ASF_HARNESS_BINARY=/path/to/claude ASF_HARNESS_SHA256=<hex> \
#   ./build.sh
# Nothing is fetched here: a binary whose SHA-256 is not the given one never enters the build.
set -euo pipefail

die() {
  echo "build.sh: $*" >&2
  exit 2
}

base="${ASF_TEMPLATE_BASE:-}"
case "$base" in
  *@sha256:*) ;;
  *) die "set ASF_TEMPLATE_BASE to a base image pinned by digest (name@sha256:...)" ;;
esac

version="${ASF_HARNESS_VERSION:-}"
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "set ASF_HARNESS_VERSION to the Runner's pinned harness version (x.y.z)"
binary="${ASF_HARNESS_BINARY:-}"
[ -f "$binary" ] || die "set ASF_HARNESS_BINARY to the downloaded harness binary"
want="${ASF_HARNESS_SHA256:-}"
[[ $want =~ ^[0-9a-f]{64}$ ]] || die "set ASF_HARNESS_SHA256 to the release's SHA-256 of the binary (64 hex)"

if ! command -v e2b >/dev/null 2>&1; then
  die "the e2b CLI is not installed"
fi

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$here/asf-lockdown" "$work/asf-lockdown"
cp "$here/managed-settings.json" "$work/managed-settings.json"
mkdir "$work/harness"
# Copy first, then hash the copy: the bytes checked are the bytes built.
cp "$binary" "$work/harness/claude"
have="$(sha256sum -- "$work/harness/claude" | cut -d' ' -f1)"
[ "$have" = "$want" ] || die "the harness binary's SHA-256 is not ASF_HARNESS_SHA256; nothing was built"
# The CLI reads the Dockerfile itself and does not expand an ARG in FROM: write both values out.
# shellcheck disable=SC2016 # the Dockerfile's own ${...}, not this shell's
sed -e '/^ARG BASE=/d' -e '/^ARG HARNESS_VERSION=/d' -e 's|${BASE}|'"$base"'|g' -e 's|${HARNESS_VERSION}|'"$version"'|g' \
  "$here/Dockerfile" >"$work/Dockerfile"
grep -qxF "FROM $base" "$work/Dockerfile" || die "the Dockerfile's FROM is not the pinned base; nothing was built"

(cd "$work" && e2b template create asf-step --path "$work" --dockerfile Dockerfile)

echo
echo "Pin the template ID and the build ID printed above, and the harness digest, in deployment config:"
echo "  sandbox.templateDigest: <build ID>"
echo "  harness.digests: { \"${version}\": \"sha256:${have}\" }"
