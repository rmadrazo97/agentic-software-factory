#!/usr/bin/env bash
# Only for a host that is thrown away after the run (.github/workflows/conformance.yml). Never run it
# on a host that has E2B Embed: E2B's compose project is always named `e2b`, so this would take over
# the running one, whatever the folder, and replace its API key. To make the two settings of
# core/README.md §8.2 on a real host, follow that section by hand.
#
# Installs E2B Embed with the compose files by commit and sha256, every image by digest and E2B's
# usage report off, then makes those two settings.
#
#   EMBED_DIR=<empty dir> TEAM_API_KEY=e2b_<32 hex> scripts/conformance-host/install-embed.sh up <listenHost>
#   EMBED_DIR=<that dir> scripts/conformance-host/install-embed.sh logs
#
# `up` refuses, before it writes anything, unless GITHUB_ACTIONS=true or ASF_THROWAWAY_HOST=1, on a
# folder that holds anything, and on a host with a container or a volume of a project named `e2b`.
set -euo pipefail

die() { echo "install-embed: refused: $*" >&2; exit 1; }
usage() { grep '^#   EMBED_DIR=' "${BASH_SOURCE[0]}" | sed 's/^# *//' >&2; exit 2; }
: "${EMBED_DIR:?}"
commit=17530141eaf09b873dd3fe0707398891fb44c063 # E2B Embed 0.32.0
base="https://raw.githubusercontent.com/e2b-dev/runtime/$commit/embed/compose"

pin() { sed -i -E "s#^($1=[^ @]+)#\1@$2#" .env; }

case ${1:-} in
  up)
    listen_host=${2:-}
    [[ $listen_host =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || usage
    [ "${GITHUB_ACTIONS:-}" = true ] || [ "${ASF_THROWAWAY_HOST:-}" = 1 ] ||
      die "this is for a throwaway host only (ASF_THROWAWAY_HOST=1 says that this is one)"
    if [ -e "$EMBED_DIR" ] || [ -L "$EMBED_DIR" ]; then
      held=$(ls -A "$EMBED_DIR") || die "$EMBED_DIR cannot be read"
      [ -z "$held" ] || die "$EMBED_DIR is not empty"
    fi
    # Volumes too: after a plain `compose down` they still hold E2B's database and its key.
    label=label=com.docker.compose.project=e2b
    held=$(docker ps --all --quiet --filter "$label" && docker volume ls --quiet --filter "$label") ||
      die "docker did not say whether this host has E2B Embed"
    [ -z "$held" ] || die "this host has a compose project named e2b"
    : "${TEAM_API_KEY:?}"
    mkdir -p "$EMBED_DIR"
    cd "$EMBED_DIR"
    curl -fsSL -o compose.yaml "$base/compose.yaml"
    curl -fsSL -o .env "$base/.env"
    sha256sum -c - <<'S'
370d08088c2bf137260261bcf804bf4506f2105a58769453e7a6909132aac70a  compose.yaml
a0cd6cd456b2ab869dde16a6ccbda8f7212e5ce2d0268654310fa8442ec1c940  .env
S
    pin E2B_API_IMAGE sha256:60c0c11e49b733f8b2cba59762e8ab3b8be8378cd116ba8c8c8b867b0bddcb0c
    pin E2B_DB_MIGRATOR_IMAGE sha256:1f23f4edc22a16f86435b1fd165d7d2f5da43fe5316f64c92ea2fee2ee9c5ba7
    pin E2B_CLIENT_PROXY_IMAGE sha256:815fd78fc245f565b9bec1d1494fd970277b23d431c9b4472efdb0d80543bccf
    pin E2B_CLICKHOUSE_MIGRATOR_IMAGE sha256:6e519f225d0aea9de2d33c5fd1e48a4884437b9e118ed97b3f2d0b89ad6ceeb0
    pin E2B_DASHBOARD_IMAGE sha256:c4291f5e0da1b3511a521bf19f302cadfbcf39bf9f5f91ac390a4b33b8f98cbd
    pin E2B_TOOLS_IMAGE sha256:93152ab2a4f4945c82e0a88010cf6a5cee4f61762cd79d1d6b1d100fe96b7396
    pin E2B_NODE_E2B_IMAGE sha256:0a8a6c62b33a125d841cccfd04d914aa04d96445751e67d2b1e1ae053487d63b
    pin E2B_SEED_IMAGE sha256:4a5f6141e1c8486d3b150b0b2433e0a81fc08783cc95773ef878deac776f8a3d
    printf '\nE2B_USAGE_REPORT=off\nTEAM_API_KEY=%s\n' "$TEAM_API_KEY" >>.env
    chmod 600 .env
    cat >compose.override.yaml <<S
services:
  postgres: { image: "postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5" }
  redis: { image: "redis:7.4.12@sha256:19f8c410eb398a34e767a57c9fd37cb9fb6e8c7b34439db8e8b856d861c10669" }
  clickhouse: { image: "clickhouse/clickhouse-server:25.8.30.16@sha256:f3f6c013eee7f922b130078afc77626e72d37b4071b85ba92a675aa002d59e34" }
  vector: { image: "timberio/vector:0.62.0-alpine@sha256:149c77c09aabf16a3aa543abf9cea2e2152c1d9a7d4a45669fe7ad05f4ed8b27" }
  orchestrator: { environment: { ALLOW_SANDBOX_INTERNAL_CIDRS: "$listen_host/32" } }
S
    images=$(docker compose config --images)
    if grep -v '@sha256:' <<<"$images"; then
      echo "install-embed: the images above have no digest; nothing was started" >&2
      exit 1
    fi
    # The api reads the limits when it starts, so they come first.
    docker compose --progress quiet up --quiet-pull seed >/dev/null
    docker compose exec -T postgres psql -U postgres \
      -c "UPDATE public.default_limits SET max_length_hours = 4" \
      -c "UPDATE public.project_limits SET max_length_hours = 4"
    docker compose --progress quiet up -d --wait --quiet-pull
    ;;
  logs)
    cd "$EMBED_DIR"
    docker compose ps -a --format '{{.Service}} {{.State}} {{.Health}} {{.ExitCode}}' || true
    # Keys and tokens cut: a throwaway host's log is still public.
    docker compose logs --no-color --tail 60 preflight host-setup fetch-artifacts base-template orchestrator api 2>&1 |
      sed -E 's/e2b_[0-9A-Za-z]+/[key]/g; s/([Tt]oken[A-Za-z_"]*[=: ]+"?)[^", ]+/\1[cut]/g' | cut -c1-600 | tail -200
    ;;
  *) usage ;;
esac
