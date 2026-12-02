# syntax=docker/dockerfile:1
# The service image (plan-v0.6 §3.7, plan-v0.8 3.1): Node 24 (plan-v0.8 §4), the built service, the
# pinned Envoy and the dump tools (pg_dump/pg_restore of the server's major version, and age). One image;
# `compose.yaml` runs it beside Postgres 16. Build from the repository root (the core pack lives
# beside core/), with every base pinned by digest: `scripts/image-build.sh` refuses anything else.
#
#   ASF_NODE_IMAGE=node:24-bookworm-slim@sha256:<digest> \
#   ASF_ENVOY_IMAGE=envoyproxy/envoy:v1.34.1@sha256:<digest> \
#   ASF_POSTGRES_IMAGE=postgres:16-bookworm@sha256:<digest> scripts/image-build.sh
#
# No secret is built in: service.yaml, the App key, the API tokens and the E2B key are mounted at
# run time (compose.yaml), each a 0600 file of the service user. No age identity ever: the image
# holds the age binary, and the host config holds only the recipient (inv-82).
ARG NODE_IMAGE
ARG ENVOY_IMAGE
ARG POSTGRES_IMAGE

FROM ${ENVOY_IMAGE} AS envoy

# The pinned Postgres image is read for its PGDG apt source and signing key only (below).
FROM ${POSTGRES_IMAGE} AS pg

FROM ${NODE_IMAGE} AS build
ENV CI=true
WORKDIR /src
COPY core/ core/
COPY packs/core/ packs/core/
# v1.x (V1x contracts design D5): the two add-on packs are workspace members (`pnpm-workspace.yaml`,
# `tsconfig.json` references), so the frozen install and `tsc -b` need their sources. Copied, not
# switched on: the service reads an add-on pack only when the client's lock pins it (inv-X-1).
COPY packs/security/ packs/security/
COPY packs/new-product/ packs/new-product/
WORKDIR /src/core
# The lockfile is frozen; the build is the workspace's own (`tsc -b`).
RUN corepack enable \
 && pnpm install --frozen-lockfile \
 && pnpm run build \
 && pnpm prune --prod --config.ignore-scripts=true

FROM ${NODE_IMAGE}
# v0.8 3.1: the dump and the restore check run `pg_dump`/`pg_restore` of the server's own major
# version, so they come from PGDG, whose source line and signing key are copied from the pinned
# Postgres image (no key is fetched at build time). The build fails if that source is not for this
# Debian release or does not name PG_MAJOR: the Node and Postgres bases must share a release.
ARG PG_MAJOR=16
COPY --from=pg /usr/local/share/keyrings/postgres.gpg.asc /usr/local/share/keyrings/postgres.gpg.asc
COPY --from=pg /etc/apt/sources.list.d/pgdg.list /etc/apt/sources.list.d/pgdg.list
# git (forge mirrors, the checkout), ssh (the seat box's runner, the PoC VM), CA certificates,
# age (the dump is encrypted before it leaves the host), the Postgres client of PG_MAJOR.
# No Docker, no sudo; nothing setuid is added.
# (slim images drop the man folders, which postgresql-client-common's update-alternatives needs.)
RUN . /etc/os-release \
 && grep -q "signed-by=/usr/local/share/keyrings/postgres.gpg.asc .* ${VERSION_CODENAME}-pgdg main ${PG_MAJOR}\$" \
      /etc/apt/sources.list.d/pgdg.list \
 && mkdir -p /usr/share/man/man1 /usr/share/man/man7 \
 && apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client ca-certificates age "postgresql-client-${PG_MAJOR}" \
 && rm -rf /var/lib/apt/lists/* \
 && pg_dump --version | grep -q " ${PG_MAJOR}\." \
 && age --version
# Envoy runs as its own user (`deploy.proxy.envoyUser`): the host firewall is keyed on this uid
# (scripts/envoy-firewall.sh). Never root, never the service's own.
RUN groupadd --system --gid 990 asf-envoy \
 && useradd --system --uid 990 --gid 990 --no-create-home --shell /usr/sbin/nologin asf-envoy \
 && install -d -m 0711 /var/lib/asf/envoy
COPY --from=envoy /usr/local/bin/envoy /opt/asf/envoy/envoy
COPY --from=build /src /opt/asf/src
WORKDIR /opt/asf/src/core
# `factory-admin` (plan-v0.8 3.1): the host-only command table, run with `docker compose exec`;
# not a door (it listens on nothing). `restore --check` reads the age identity on stdin only.
RUN printf '#!/bin/sh\nexec node /opt/asf/src/core/packages/service/dist/ops/factory-admin.js "$@"\n' > /usr/local/bin/factory-admin \
 && chmod 0755 /usr/local/bin/factory-admin
# The release this image is and when it was built (`GET /healthz`: version and image age;
# `patch.stale` compares the running release with the one offered). The release job passes both;
# an image built without them reports `unreleased` and no age.
ARG ASF_RELEASE=unreleased
ARG ASF_BUILT_AT=
ENV ASF_RELEASE=${ASF_RELEASE} ASF_BUILT_AT=${ASF_BUILT_AT}
# The service runs as root inside the container so it can start Envoy as asf-envoy (CAP_SETUID);
# compose.yaml drops every other capability. Its config is the mounted service.yaml.
# Accepted risk (review m3), until a later rung moves Envoy's start into a small root helper (or a
# user-namespace remap) and runs Node as a plain user: a compromise of the Node process is root in the
# host network namespace with the six capabilities compose.yaml adds, so it can switch to any uid,
# Envoy's included. Recorded in core/.build/notes/v0.6-closeout.md.
ENTRYPOINT ["node", "packages/service/dist/main.js"]
CMD ["--config", "/etc/asf/service.yaml"]
