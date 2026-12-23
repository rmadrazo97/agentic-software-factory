# The step template for the e2b adapter (plan-v0.6 §3.2, plan-v0.7 3.5). Built by build.sh on the
# KVM host; its E2B build ID is pinned as `templateDigest` in deployment config.
#
# Holds: the run user `asf` (no password, no sudo), the tools the adapter's scripts need, the
# root-only lockdown and, from v0.7, the pinned harness binary (`claude`, root-owned, read-only to
# the run user) at `/opt/asf/harness/<version>/claude`. build.sh checks the binary against the
# release's SHA-256 before it enters the build context and prints the `sha256:` digest to record
# in `DeployConfig.harness.digests`; the adapter hashes it again in every microVM before any
# worktree byte arrives (inv-66). Holds no credential, login or token: on a key route the harness
# sees a placeholder only, the proxy adds the key (inv-62). No Docker: a docker group would let
# the run user change the firewall (see the adapter notes; nested Docker is allowed by plan, not
# required).
ARG BASE=debian:bookworm-slim
FROM ${BASE}
# The harness version the binary in `harness/claude` reports; build.sh sets it (no default).
ARG HARNESS_VERSION=

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    bash ca-certificates coreutils git gawk iptables libcap2-bin procps tar \
  && rm -rf /var/lib/apt/lists/*

# Not uid 1000: E2B has made its own user `user`, which gets 1000, before these steps run.
RUN useradd --create-home --home-dir /home/asf --shell /bin/bash --uid 2000 --user-group asf \
  && passwd -l asf \
  && chmod 0700 /home/asf

COPY asf-lockdown /usr/local/sbin/asf-lockdown
RUN chown root:root /usr/local/sbin/asf-lockdown && chmod 0700 /usr/local/sbin/asf-lockdown

# The pinned harness (3.5): root-owned, 0755, in a root-owned folder per version, so the run user
# can run it but never replace it. Auto-update is off in every launch and, below, by policy.
COPY harness/claude /opt/asf/harness/${HARNESS_VERSION}/claude
RUN printf '%s' "${HARNESS_VERSION}" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' \
  && chown -R root:root /opt/asf \
  && chmod 0755 /opt/asf /opt/asf/harness "/opt/asf/harness/${HARNESS_VERSION}" \
  && chmod 0755 "/opt/asf/harness/${HARNESS_VERSION}/claude"

# Managed (policy) settings: loaded whatever `--setting-sources` says, and not writable by the run
# user. Bypass mode can never be switched on; updates and nonessential traffic stay off.
COPY managed-settings.json /etc/claude-code/managed-settings.json
RUN chown -R root:root /etc/claude-code \
  && chmod 0755 /etc/claude-code \
  && chmod 0644 /etc/claude-code/managed-settings.json

# No setuid or setgid binary: the run user has no way back to root inside the VM. E2B changes the
# image again after this step, so asf-lockdown repeats and checks this in every VM.
RUN find / -xdev -type f \( -perm -4000 -o -perm -2000 \) -exec chmod ug-s {} + \
  && test -z "$(find / -xdev -type f \( -perm -4000 -o -perm -2000 \) -print -quit)"
