#!/usr/bin/env bash
# The factory's install kit (plan v0.8 3.1): one KVM host in the client's cloud account.
#
#   deploy/install.sh --config deploy.yaml                  # image by digest, Compose, dump, hook
#   deploy/install.sh --config deploy.yaml --restore-check < identity-file
#
# Steps, each idempotent (a second run changes nothing it already did):
#   1. refuse a host with no KVM, no Docker Compose or no socat (the session hook sends with it);
#   2. read deploy.yaml: both images pinned by digest; refuse any age identity in it, in the config
#      folder or in the channel folder (inv-82: the host holds only the recipient); refuse a
#      service.yaml with no deploy.dump (no dump, no restore check: the install gate needs both);
#   3. lay down /opt/asf/{compose.yaml,compose.env}, the session hook and its PAM lines;
#   4. pull by digest and `up --no-build`: the host never builds;
#   5. the first encrypted dump (`factory-admin dump`, skipped when one is less than 20 hours old);
#   6. with --restore-check: the restore check, the identity read from stdin and handed to the
#      container on a pipe; it is never written to this host. Until it passes, no lane but
#      `session` starts (`install-incomplete`).
#
# It adds no user, SSH key, token or agent of ours (inv-84): no useradd, no authorized_keys, no
# `docker login` (the registry is the client's, reached with the host's own credentials). Operator
# access is a cloud-managed pass only (decision 62): a 30-minute per-client grant made with the
# cloud's own tool; the session hook reports each sshd/login session, the cloud audit log records it.
#
# --root DIR installs under DIR instead of / (tests, image builds); everything else is the same.
set -euo pipefail
umask 077

kit_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
core_dir="$(cd "$kit_dir/.." && pwd)"

die() {
  echo "install: refused: $*" >&2
  exit 1
}
say() { echo "install: $*"; }
usage() {
  echo "usage: install.sh --config deploy.yaml [--restore-check] [--root DIR]" >&2
  exit 2
}

config=''
root='/'
restore=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --config)
      [ "$#" -ge 2 ] || usage
      config="$2"
      shift 2
      ;;
    --root)
      [ "$#" -ge 2 ] || usage
      root="$2"
      shift 2
      ;;
    --restore-check)
      restore=1
      shift
      ;;
    -h | --help) usage ;;
    *) usage ;;
  esac
done
[ -n "$config" ] || usage
[ -f "$config" ] || die "no such config file: $config"
[ -d "$root" ] || die "no such root: $root"
R="${root%/}"

# ---- 1. the host -------------------------------------------------------------------------------
if [ "$R" = '' ] && [ "$(id -u)" -ne 0 ]; then die "run as root"; fi
[ -c "$R/dev/kvm" ] || die "no KVM on this host (/dev/kvm): the factory's sandboxes need it"
command -v docker >/dev/null 2>&1 || die "docker is required"
docker compose version >/dev/null 2>&1 || die "the docker compose plugin is required"
command -v socat >/dev/null 2>&1 || die "socat is required (the session hook sends with it)"

# ---- 2. deploy.yaml ----------------------------------------------------------------------------
AGE_IDENTITY='AGE-SECRET-KEY-1'
grep -qi -- "$AGE_IDENTITY" "$config" && die "the config holds an age identity; the host holds the recipient only"

declare -A cfg=()
n=0
while IFS= read -r line || [ -n "$line" ]; do
  n=$((n + 1))
  [[ "$line" =~ ^[[:space:]]*(#.*)?$ ]] && continue
  if [[ "$line" =~ ^([A-Za-z]+):[[:space:]]+([^[:space:]#\"\']+)[[:space:]]*(#.*)?$ ]]; then
    key="${BASH_REMATCH[1]}"
    value="${BASH_REMATCH[2]}"
  else
    die "line $n: only flat 'key: value' lines are read"
  fi
  case "$key" in
    image | postgresImage | configDir | channelDir) ;;
    *) die "line $n: unknown key '$key'" ;;
  esac
  [ -z "${cfg[$key]+x}" ] || die "line $n: '$key' given twice"
  cfg[$key]="$value"
done <"$config"
for key in image postgresImage configDir channelDir; do
  [ -n "${cfg[$key]+x}" ] || die "missing key '$key'"
done

pinned() { [[ $1 =~ ^[a-z0-9][a-z0-9._-]*(:[0-9]{1,5})?(/[a-z0-9][a-z0-9._-]*)*(:[A-Za-z0-9._-]{1,128})?@sha256:[0-9a-f]{64}$ ]]; }
pinned "${cfg[image]}" || die "image must be pinned by digest (name[:tag]@sha256:<64 hex>)"
pinned "${cfg[postgresImage]}" || die "postgresImage must be pinned by digest (name[:tag]@sha256:<64 hex>)"
for key in configDir channelDir; do
  d="${cfg[$key]}"
  [[ $d =~ ^/[A-Za-z0-9._/-]*$ && $d != *..* ]] || die "$key must be an absolute path"
  [ -d "$R$d" ] || die "$key does not exist: $d"
done
[ -f "$R${cfg[configDir]}/service.yaml" ] || die "no service.yaml in ${cfg[configDir]}"
# v0.8 security review 6: without `deploy.dump` the install gate never closes and no dump is taken;
# refuse before anything is written or started (the service validates the block itself at start).
dump_block() {
  awk '
    /^[^[:space:]#]/ { top = ($0 ~ /^deploy:[[:space:]]*(#.*)?$/) }
    top && /^[[:space:]]+dump:/ { found = 1 }
    END { exit found ? 0 : 1 }
  ' "$1"
}
dump_block "$R${cfg[configDir]}/service.yaml" || die "service.yaml has no deploy.dump: the nightly dump and the restore check need it"
# Request V8-F 6: the image the host pulls is the one the service's own config pins
# (`deploy.image.digest`, when given), never another digest.
pinned_digest() {
  awk '
    /^[^[:space:]#]/ { top = ($0 ~ /^deploy:[[:space:]]*(#.*)?$/); img = 0; next }
    top && /^  [^[:space:]#]/ { img = ($0 ~ /^  image:[[:space:]]*(#.*)?$/); next }
    top && img && /^[[:space:]]+digest:/ { sub(/^[[:space:]]+digest:[[:space:]]*/, ""); sub(/[[:space:]]*(#.*)?$/, ""); gsub(/["\047]/, ""); print; exit }
  ' "$1"
}
want=$(pinned_digest "$R${cfg[configDir]}/service.yaml")
if [ -n "$want" ] && [ "$want" != "${cfg[image]##*@}" ]; then
  die "image's digest is not service.yaml's deploy.image.digest"
fi
for d in "${cfg[configDir]}" "${cfg[channelDir]}"; do
  if grep -rqsi -- "$AGE_IDENTITY" "$R$d"; then
    die "$d holds an age identity; the host holds the recipient only (the client's vault holds the key)"
  fi
done

# ---- 3. files ----------------------------------------------------------------------------------
changed=0
# put SRC DEST MODE: writes DEST only when its content differs.
put() {
  if [ -f "$2" ] && cmp -s "$1" "$2"; then
    chmod "$3" "$2"
    return 0
  fi
  install -D -m "$3" "$1" "$2"
  changed=1
}
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

put "$core_dir/compose.yaml" "$R/opt/asf/compose.yaml" 0644
{
  echo "# Written by deploy/install.sh from deploy.yaml. Image references and host folders only."
  echo "ASF_SERVICE_IMAGE=${cfg[image]}"
  echo "ASF_POSTGRES_IMAGE=${cfg[postgresImage]}"
  echo "ASF_CONFIG_DIR=${cfg[configDir]}"
  echo "ASF_E2B_CHANNEL=${cfg[channelDir]}"
} >"$tmp/compose.env"
put "$tmp/compose.env" "$R/opt/asf/compose.env" 0600

# The session hook (inv-84) and its socket folder, recreated at boot by systemd-tmpfiles.
put "$kit_dir/hook/asf-session-hook" "$R/usr/local/lib/asf/asf-session-hook" 0755
echo 'd /run/asf-access 0700 root root -' >"$tmp/asf-access.conf"
put "$tmp/asf-access.conf" "$R/etc/tmpfiles.d/asf-access.conf" 0644
[ -d "$R/run/asf-access" ] || install -d -m 0700 "$R/run/asf-access"
pam_line='session optional pam_exec.so quiet /usr/local/lib/asf/asf-session-hook'
for svc in sshd login; do
  pam="$R/etc/pam.d/$svc"
  if [ ! -f "$pam" ]; then
    say "no /etc/pam.d/$svc: its sessions are not reported"
    continue
  fi
  if ! grep -qxF -- "$pam_line" "$pam"; then
    printf '%s\n' "$pam_line" >>"$pam"
    changed=1
  fi
done
if [ "$changed" -eq 1 ]; then say "files written"; else say "files unchanged"; fi

# ---- 4. Compose, by digest ---------------------------------------------------------------------
dc() { docker compose --env-file "$R/opt/asf/compose.env" -f "$R/opt/asf/compose.yaml" "$@"; }
dc pull --quiet
dc up --detach --wait --no-build --remove-orphans

# ---- 5. the first dump -------------------------------------------------------------------------
dc exec -T service factory-admin dump --if-older-hours 20

# ---- 6. the restore check ----------------------------------------------------------------------
if [ "$restore" -eq 1 ]; then
  [ -t 0 ] && die "pipe the identity file on stdin; it is never copied to this host"
  dc exec -T service factory-admin restore --check --identity -
  say "restore check passed: every lane may start"
else
  say "install incomplete: no lane but 'session' starts until the restore check passes."
  say "the client's contact runs: deploy/install.sh --config <deploy.yaml> --restore-check < <identity file>"
fi
