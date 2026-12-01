#!/usr/bin/env bash
# Builds the service image (plan-v0.6 §3.7) with `docker compose build`, after checking that every
# base image is pinned by digest (`<name>[:tag]@sha256:<64 hex>`): an unpinned base could change
# under the same name. Postgres's image must be pinned too: compose.yaml runs it, and the build
# takes the dump tools' PGDG source from it (plan-v0.8 3.1). v0.8: the build lives in the overlay
# compose.build.yaml, so a client host (deploy/install.sh) runs compose.yaml by digest and never
# builds. The result is tagged `asf-service:local` unless ASF_SERVICE_IMAGE names another tag.
#
#   ASF_NODE_IMAGE=... ASF_ENVOY_IMAGE=... ASF_POSTGRES_IMAGE=... \
#   ASF_CONFIG_DIR=... ASF_E2B_CHANNEL=... scripts/image-build.sh
set -euo pipefail

core_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
die() { echo "image-build: $*" >&2; exit 1; }

pinned() { [[ ${1:-} =~ ^[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}$ ]]; }
for v in ASF_NODE_IMAGE ASF_ENVOY_IMAGE ASF_POSTGRES_IMAGE; do
  pinned "${!v:-}" || die "$v must name an image pinned by digest (name[:tag]@sha256:<64 hex>)"
done
command -v docker >/dev/null 2>&1 || die "docker is required"
export ASF_SERVICE_IMAGE="${ASF_SERVICE_IMAGE:-asf-service:local}"
docker compose -f "$core_dir/compose.yaml" -f "$core_dir/compose.build.yaml" build service
