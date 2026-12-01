# The step template for the e2b adapter (plan-v0.6 §3.2). Built by build.sh on the KVM host;
# its E2B build ID is pinned as `templateDigest` in deployment config.
#
# Holds: the run user `asf` (no password, no sudo), the tools the adapter's scripts need, and the
# root-only lockdown. Holds no credential, harness, login or token: the harness folder never
# enters the sandbox (inv-51). No Docker: a docker group would let the run user change the
# firewall (see the adapter notes; nested Docker is allowed by plan, not required).
ARG BASE=debian:bookworm-slim
FROM ${BASE}

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    bash ca-certificates coreutils git gawk iptables procps tar \
  && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --home-dir /home/asf --shell /bin/bash --uid 1000 asf \
  && passwd -l asf \
  && chmod 0700 /home/asf

COPY asf-lockdown /usr/local/sbin/asf-lockdown
RUN chown root:root /usr/local/sbin/asf-lockdown && chmod 0700 /usr/local/sbin/asf-lockdown

# No setuid or setgid binary: the run user has no way back to root inside the VM.
RUN find / -xdev -type f \( -perm -4000 -o -perm -2000 \) -exec chmod ug-s {} + \
  && test -z "$(find / -xdev -type f \( -perm -4000 -o -perm -2000 \) -print -quit)"
