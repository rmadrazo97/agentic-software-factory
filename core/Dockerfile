# syntax=docker/dockerfile:1
# The service image (plan-v0.6 §3.7): Node 24 (plan-v0.8 §4), the built service and the pinned Envoy. One image;
# `compose.yaml` runs it beside Postgres 16. Build from the repository root (the core pack lives
# beside core/), with both bases pinned by digest: `scripts/image-build.sh` refuses anything else.
#
#   ASF_NODE_IMAGE=node:24-bookworm-slim@sha256:<digest> \
#   ASF_ENVOY_IMAGE=envoyproxy/envoy:v1.34.1@sha256:<digest> scripts/image-build.sh
#
# No secret is built in: service.yaml, the App key, the API tokens and the E2B key are mounted at
# run time (compose.yaml), each a 0600 file of the service user.
ARG NODE_IMAGE
ARG ENVOY_IMAGE

FROM ${ENVOY_IMAGE} AS envoy

FROM ${NODE_IMAGE} AS build
ENV CI=true
WORKDIR /src
COPY core/ core/
COPY packs/core/ packs/core/
WORKDIR /src/core
# The lockfile is frozen; the build is the workspace's own (`tsc -b`).
RUN corepack enable \
 && pnpm install --frozen-lockfile \
 && pnpm run build \
 && pnpm prune --prod --config.ignore-scripts=true

FROM ${NODE_IMAGE}
# git (forge mirrors, the checkout), ssh (the seat box's runner, the PoC VM), CA certificates.
# No Docker, no sudo; nothing setuid is added.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Envoy runs as its own user (`deploy.proxy.envoyUser`): the host firewall is keyed on this uid
# (scripts/envoy-firewall.sh). Never root, never the service's own.
RUN groupadd --system --gid 990 asf-envoy \
 && useradd --system --uid 990 --gid 990 --no-create-home --shell /usr/sbin/nologin asf-envoy \
 && install -d -m 0711 /var/lib/asf/envoy
COPY --from=envoy /usr/local/bin/envoy /opt/asf/envoy/envoy
COPY --from=build /src /opt/asf/src
WORKDIR /opt/asf/src/core
# The service runs as root inside the container so it can start Envoy as asf-envoy (CAP_SETUID);
# compose.yaml drops every other capability. Its config is the mounted service.yaml.
# Accepted risk (review m3), until a later rung moves Envoy's start into a small root helper (or a
# user-namespace remap) and runs Node as a plain user: a compromise of the Node process is root in the
# host network namespace with the six capabilities compose.yaml adds, so it can switch to any uid,
# Envoy's included. Recorded in core/.build/notes/v0.6-closeout.md.
ENTRYPOINT ["node", "packages/service/dist/main.js"]
CMD ["--config", "/etc/asf/service.yaml"]
