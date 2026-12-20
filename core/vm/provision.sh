#!/bin/bash
# provision.sh: makes a fresh Ubuntu VM into the factory's PoC VM (plan §3; invariants 2, 4, 5,
# 7 of §13). Runs as root inside the VM; scripts/poc-setup.sh streams this folder in (no host
# mount exists) and runs:
#
#   bash provision.sh --src <folder> [--runner-only <sha256>]
#
# <folder> holds: provision.sh, asf-runner, nftables.conf, skel/, asf-ctl.pub (the service's
# runner key) and provision.env (key=value lines: claude_version, api_port, mcp_port). AU-7: also
# toolchain.sh and toolchains.lock (Node 24 LTS and corepack from the official tarball, checked
# against the pinned table; Ubuntu's Node 18 is no longer installed: issue #5), and the pinned
# pnpm in a root-owned corepack cache that the run user's skeleton links to (issue #5).
# Safe to run again: every step converges to the same state. Prints
# `ASF-PROVISION-OK <claude version> <harness binary path>` as its last line on success.
#
# --runner-only <sha256> (#36; `scripts/poc.sh restart` after a `git pull`): <folder> needs
# provision.sh and asf-runner only, and asf-runner must have the SHA-256 the host computed (a
# truncated or altered transfer is refused). On a VM provisioned before, it replaces the runner
# exactly as the full run does (root-owned, 0755, by rename) and touches nothing else: no package,
# user, sudoers, sshd, nftables, skeleton or harness. Prints `ASF-RUNNER-OK <sha256 of the
# installed runner>` on success.
#
# Result:
# - `asf-run` holds the claude login and nothing else: no sudo, no groups, no ssh login, no
#   cron, at or linger, and an nftables rule that lets it reach only the MCP port on loopback
#   and the public internet.
# - `asf-ctl` is the ssh login; its key may only run `sudo /usr/local/lib/asf/asf-runner` (the
#   VM's one sudoers line) and forward the MCP port back from the host.
# - The pinned, unmodified `claude` is root-owned under /opt/asf/harness/<version>/.
set -euo pipefail
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH LC_ALL=C DEBIAN_FRONTEND=noninteractive
umask 022

readonly RUN_USER=asf-run CTL_USER=asf-ctl
readonly LIB=/usr/local/lib/asf HARNESS_ROOT=/opt/asf/harness
readonly KEYS_DIR=/etc/ssh/asf_authorized_keys
readonly CLAUDE_PKG=@anthropic-ai/claude-code

say() { printf 'provision: %s\n' "$*"; }
die() {
  printf 'provision: error: %s\n' "$*" >&2
  exit 1
}

[ "$(id -u)" -eq 0 ] || die "run as root"
SRC=''
RUNNER_ONLY=0
RUNNER_SHA=''
while [ "$#" -gt 0 ]; do
  case $1 in
    --src)
      SRC=${2:-}
      shift 2
      ;;
    --runner-only)
      RUNNER_ONLY=1
      RUNNER_SHA=${2:-}
      [[ $RUNNER_SHA =~ ^[0-9a-f]{64}$ ]] || die "--runner-only needs the runner's SHA-256"
      shift 2
      ;;
    *) die "unknown argument: $1" ;;
  esac
done
if [ -z "$SRC" ] || [ ! -d "$SRC" ]; then die "--src <folder> is required"; fi

# The one way the runner is installed (both paths): written to a temp name of its own in $LIB, the
# installed bytes checked (they parse; with a SHA-256 given, they have it), then renamed over the
# old one. bash reads a script as it runs, so a runner still running (a step's exec) keeps reading
# its own file, and the next call reads the whole new one. A check that fails leaves the old runner.
install_runner() { # [sha256 the installed runner must have]
  local tmp got
  [ -f "$SRC/asf-runner" ] || die "missing asf-runner"
  tmp=$(mktemp "$LIB/.asf-runner.XXXXXX") || die "cannot write the runner"
  if ! install -m 0755 -o root -g root "$SRC/asf-runner" "$tmp"; then
    rm -f "$tmp"
    die "cannot write the runner"
  fi
  if ! bash -n "$tmp"; then
    rm -f "$tmp"
    die "asf-runner does not parse"
  fi
  if [ -n "${1:-}" ]; then
    got=$(sha256sum <"$tmp" | awk '{ print $1 }')
    if [ "$got" != "$1" ]; then
      rm -f "$tmp"
      die "asf-runner does not match the SHA-256 the host sent"
    fi
  fi
  mv -f "$tmp" "$LIB/asf-runner"
}

if [ "$RUNNER_ONLY" = 1 ]; then
  # Only over a provisioned VM: its users, sudoers line and folders are the full run's to make.
  if [ ! -d "$LIB" ] || [ -L "$LIB" ] || [ "$(stat -c '%u' "$LIB")" != 0 ] || [ ! -f /etc/sudoers.d/asf ]; then
    die "the VM is not provisioned: run scripts/poc-setup.sh"
  fi
  [ -z "$(find "$LIB" -maxdepth 0 -perm /022 -print -quit)" ] || die "$LIB is writable by others"
  install_runner "$RUNNER_SHA"
  [ "$(stat -c '%u' "$LIB/asf-runner")" = 0 ] || die "$LIB/asf-runner is not root-owned"
  [ -z "$(find "$LIB/asf-runner" -perm /022 -print -quit)" ] || die "$LIB/asf-runner is writable by others"
  say "runner replaced; nothing else changed"
  echo "ASF-RUNNER-OK $(sha256sum "$LIB/asf-runner" | awk '{ print $1 }')"
  exit 0
fi

# provision.env is parsed, never sourced: each value must match its own pattern.
claude_version='' api_port=7461 mcp_port=7462
while IFS= read -r line || [ -n "$line" ]; do
  [[ $line =~ ^[[:space:]]*(#.*)?$ ]] && continue
  [[ $line =~ ^([a-z_]+)=([A-Za-z0-9.+-]*)$ ]] || die "bad provision.env line"
  case ${BASH_REMATCH[1]} in
    claude_version) claude_version=${BASH_REMATCH[2]} ;;
    api_port) api_port=${BASH_REMATCH[2]} ;;
    mcp_port) mcp_port=${BASH_REMATCH[2]} ;;
    *) die "unknown provision.env key" ;;
  esac
done <"$SRC/provision.env"
[[ $api_port =~ ^[1-9][0-9]{0,4}$ && $mcp_port =~ ^[1-9][0-9]{0,4}$ && $api_port != "$mcp_port" ]] || die "bad ports"
[[ -z $claude_version || $claude_version =~ ^[0-9]+\.[0-9]+\.[0-9]+([-+][A-Za-z0-9.]+)?$ ]] || die "bad claude_version"
# AU-7: toolchain.sh and toolchains.lock (the VM's Node, checked against the pinned table).
for f in asf-runner nftables.conf asf-ctl.pub toolchain.sh toolchains.lock; do [ -f "$SRC/$f" ] || die "missing $f"; done
[ -d "$SRC/skel" ] || die "missing skel/"
pubkey=$(head -n 1 "$SRC/asf-ctl.pub")
[[ $pubkey =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [^\"]*)?$ ]] || die "asf-ctl.pub is not one ed25519 public key"

# ---- packages ----
need=()
# AU-7: Node comes from toolchain.sh (the official Node 24 tarball, by checksum), not Ubuntu's
# nodejs/npm (Node 18, end-of-life); curl and xz-utils fetch and unpack it.
for p in nftables git sudo openssh-server tar util-linux jq curl ca-certificates xz-utils; do
  dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q 'install ok installed' || need+=("$p")
done
if [ "${#need[@]}" -gt 0 ]; then
  say "installing ${need[*]}"
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends "${need[@]}" >/dev/null
fi
# Nothing may schedule work for the run user; the runner also refuses on a cron table, an at
# job or linger. Removing `at` closes one door outright.
if dpkg-query -W -f='${Status}' at 2>/dev/null | grep -q 'install ok installed'; then
  apt-get remove -y -qq at >/dev/null
fi

# ---- users ----
for u in "$RUN_USER" "$CTL_USER"; do
  if ! id "$u" >/dev/null 2>&1; then
    useradd --create-home --shell /bin/bash --user-group "$u"
    say "created user $u"
  fi
  passwd -l "$u" >/dev/null 2>&1 || true
done
# asf-run belongs to no supplementary group and its home's parent is root-owned (the runner
# empties the home before every step and refuses otherwise).
usermod -G '' "$RUN_USER"
usermod -G '' "$CTL_USER"
[ "$(stat -c '%u' /home)" = 0 ] || die "/home must be root-owned"
chmod 0700 "/home/$RUN_USER" "/home/$CTL_USER"
touch /etc/cron.deny
grep -qx "$RUN_USER" /etc/cron.deny || echo "$RUN_USER" >>/etc/cron.deny
loginctl disable-linger "$RUN_USER" >/dev/null 2>&1 || true
rm -f "/var/lib/systemd/linger/$RUN_USER"
if command -v crontab >/dev/null 2>&1; then crontab -r -u "$RUN_USER" >/dev/null 2>&1 || true; fi

# ---- kernel: root never acts on a link the run user made ----
# The runner keeps the login files across steps. Without these settings, a hard link from the
# home to a root file, or a symlink planted in /tmp, would make root act on a file the run user
# names. The runner refuses to run unless both are 1.
cat >/etc/sysctl.d/60-asf.conf <<'EOF'
# Written by vm/provision.sh (plan §3). asf-runner refuses to run without these.
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
EOF
chmod 0644 /etc/sysctl.d/60-asf.conf
sysctl -q -p /etc/sysctl.d/60-asf.conf >/dev/null || die "cannot set fs.protected_hardlinks and fs.protected_symlinks"
for s in protected_hardlinks protected_symlinks; do
  [ "$(cat "/proc/sys/fs/$s")" = 1 ] || die "fs.$s is not 1"
done

# ---- host data: nothing of the host user's for the run user to read ----
# Lima mounts its cidata ISO (host user name, uid, home path) at /mnt/lima-cidata and reads it
# at boot. A oneshot unit unmounts it once boot is done; the runner's create refuses while it
# is readable (spike S0 confirms Lima keeps working without it).
cat >/etc/systemd/system/asf-hide-cidata.service <<'EOF'
[Unit]
Description=Factory PoC: unmount Lima's cidata once boot is done
After=cloud-final.service multi-user.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'if mountpoint -q /mnt/lima-cidata; then umount /mnt/lima-cidata; fi'

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable asf-hide-cidata.service >/dev/null 2>&1
systemctl start asf-hide-cidata.service || die "cannot unmount Lima's cidata"
if grep -Eiq '^[^#]*_proxy=["'"'"']?[a-z0-9+.-]+://[^/@[:space:]]+@' /etc/environment 2>/dev/null; then
  die "/etc/environment holds a proxy URL with a credential: set propagateProxyEnv: false in vm/lima.yaml"
fi

# ---- runner, its config and the home skeleton ----
install -d -m 0755 -o root -g root "$LIB" /etc/asf
install_runner
cat >/etc/asf/runner.conf.new <<EOF
# Written by vm/provision.sh. Read by $LIB/asf-runner (root-owned, key=value).
run_user=$RUN_USER
api_port=$api_port
mcp_port=$mcp_port
EOF
chown root:root /etc/asf/runner.conf.new
chmod 0644 /etc/asf/runner.conf.new
mv -f /etc/asf/runner.conf.new /etc/asf/runner.conf

rm -rf "$LIB/skel.new"
cp -R "$SRC/skel" "$LIB/skel.new"
chown -R root:root "$LIB/skel.new"
chmod -R go-w "$LIB/skel.new"
chmod 0755 "$LIB/skel.new"
for k in .claude/.credentials.json .claude.json; do
  [ ! -e "$LIB/skel.new/$k" ] || die "the skeleton must not hold the login file $k"
done
rm -rf "$LIB/skel"
mv "$LIB/skel.new" "$LIB/skel"
# The first login happens before any step: give the home its skeleton now, never touching a
# login file that already exists.
(cd "$LIB/skel" && find . -type f -print0) | while IFS= read -r -d '' f; do
  dest="/home/$RUN_USER/${f#./}"
  install -d -o "$RUN_USER" -g "$RUN_USER" -m 0700 "$(dirname "$dest")"
  install -o "$RUN_USER" -g "$RUN_USER" -m 0600 "$LIB/skel/$f" "$dest"
done

# ---- hosts: the VM's own name resolves locally ----
# sudo looks up the host name on every call. Without a line here the lookup goes to DNS, and a
# search domain the host lent the VM (a VPN's, say) made each runner call wait about 4 s for it.
host=$(hostname)
if ! awk -v h="$host" '{ for (i = 2; i <= NF; i++) if ($i == h) f = 1 } END { exit !f }' /etc/hosts; then
  printf '127.0.1.1 %s\n' "$host" >>/etc/hosts
fi

# ---- sudo: the VM's one sudoers line ----
cat >/etc/sudoers.d/asf.new <<EOF
# Written by vm/provision.sh: asf-ctl may run the runner as root, nothing else.
Defaults!$LIB/asf-runner env_keep += "SSH_ORIGINAL_COMMAND"
$CTL_USER ALL=(root) NOPASSWD: $LIB/asf-runner
EOF
chmod 0440 /etc/sudoers.d/asf.new
visudo -cqf /etc/sudoers.d/asf.new || die "sudoers check failed"
mv -f /etc/sudoers.d/asf.new /etc/sudoers.d/asf
if grep -rqsE -- "(^|[^A-Za-z0-9_-])$RUN_USER([^A-Za-z0-9_-]|\$)" /etc/sudoers /etc/sudoers.d; then
  die "$RUN_USER appears in sudoers"
fi

# ---- ssh: asf-ctl runs the runner only and forwards the MCP port only ----
install -d -m 0755 -o root -g root "$KEYS_DIR"
printf 'restrict,port-forwarding,permitlisten="127.0.0.1:%s",command="/usr/bin/sudo %s/asf-runner" %s\n' \
  "$mcp_port" "$LIB" "$pubkey" >"$KEYS_DIR/$CTL_USER.new"
chown root:root "$KEYS_DIR/$CTL_USER.new"
chmod 0644 "$KEYS_DIR/$CTL_USER.new"
mv -f "$KEYS_DIR/$CTL_USER.new" "$KEYS_DIR/$CTL_USER"
cat >/etc/ssh/sshd_config.d/60-asf.conf <<EOF
# Written by vm/provision.sh (plan §3). The run user never logs in by ssh.
DenyUsers $RUN_USER
Match User $CTL_USER
  AuthorizedKeysFile $KEYS_DIR/%u
  AuthenticationMethods publickey
  PasswordAuthentication no
  KbdInteractiveAuthentication no
  ForceCommand /usr/bin/sudo $LIB/asf-runner
  AllowTcpForwarding remote
  PermitListen 127.0.0.1:$mcp_port
  PermitOpen none
  GatewayPorts no
  AllowAgentForwarding no
  AllowStreamLocalForwarding no
  X11Forwarding no
  PermitTTY no
  PermitTunnel no
  PermitUserRC no
# Close the Match block so no setting after this file is scoped to it.
Match all
EOF
chmod 0644 /etc/ssh/sshd_config.d/60-asf.conf
sshd -t || die "sshd configuration check failed"
systemctl try-reload-or-restart ssh.service >/dev/null 2>&1 || systemctl restart ssh >/dev/null 2>&1 || true

# ---- network: the run user's nftables rule ----
sed -E "s/^define mcp_port = [0-9]+$/define mcp_port = $mcp_port/" "$SRC/nftables.conf" >/etc/asf/nftables.conf.new
grep -qx "define mcp_port = $mcp_port" /etc/asf/nftables.conf.new || die "nftables.conf has no mcp_port define"
chown root:root /etc/asf/nftables.conf.new
chmod 0644 /etc/asf/nftables.conf.new
nft -c -f /etc/asf/nftables.conf.new || die "nftables check failed"
mv -f /etc/asf/nftables.conf.new /etc/asf/nftables.conf
cat >/etc/systemd/system/asf-nftables.service <<'EOF'
[Unit]
Description=Factory PoC: network rule for the run user
DefaultDependencies=no
Before=network-pre.target
Wants=network-pre.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/asf/nftables.conf

[Install]
WantedBy=sysinit.target
EOF
systemctl daemon-reload
systemctl enable asf-nftables.service >/dev/null 2>&1
systemctl restart asf-nftables.service
nft list table inet asf >/dev/null || die "the nftables rule is not loaded"

# ---- toolchains (AU-7): Node LTS and corepack for every step, checked against the pinned table ----
# node=default keeps the major a `factory vm toolchain sync` recorded, else Node 24. The pinned
# pnpm goes into the corepack cache and the skeleton just installed above links it. Nothing else
# (Rust, packages, Postgres) is touched here.
printf 'node=default\n' >"$SRC/toolchains.env"
bash "$SRC/toolchain.sh" apply --src "$SRC" || die "toolchain.sh failed"
[ -x /usr/local/bin/npm ] || die "no npm at /usr/local/bin/npm"
# npm and claude are Node scripts: the pinned Node first on PATH (the step's PATH reads it first too).
readonly NODE_PATH_BIN=/usr/local/bin:/usr/bin:/bin

# ---- harness: the pinned, unmodified claude, root-owned outside any home ----
if [ -z "$claude_version" ]; then
  claude_version=$(PATH=$NODE_PATH_BIN npm view "$CLAUDE_PKG" version 2>/dev/null) || die "cannot read the latest $CLAUDE_PKG version"
  [[ $claude_version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "unexpected version from npm"
fi
hdir=$HARNESS_ROOT/$claude_version
bin=$hdir/bin/claude
if [ ! -x "$bin" ]; then
  say "installing $CLAUDE_PKG@$claude_version into $hdir"
  rm -rf "$hdir.partial"
  install -d -m 0755 -o root -g root "$HARNESS_ROOT" "$hdir.partial"
  PATH=$NODE_PATH_BIN npm install --global --prefix "$hdir.partial" --no-fund --no-audit --loglevel=error \
    "$CLAUDE_PKG@$claude_version" >/dev/null || die "npm install failed"
  rm -rf "$hdir"
  # npm's bin links are relative, so the folder can move.
  mv "$hdir.partial" "$hdir"
fi
chown -R root:root "$HARNESS_ROOT"
chmod -R go-w "$HARNESS_ROOT"
[ -x "$bin" ] || die "no claude binary at $bin"
got=$(env -i PATH=$NODE_PATH_BIN HOME=/nonexistent DISABLE_AUTOUPDATER=1 "$bin" --version 2>/dev/null | head -n 1) || true
case $got in
  "$claude_version"*) ;;
  *) die "claude --version printed '$got', expected $claude_version" ;;
esac
# The owner's one-time login (`sudo -iu asf-run claude`) finds the pinned binary on PATH.
ln -sfn "$bin" /usr/local/bin/claude

# ---- self-check ----
for p in "$LIB" "$LIB/asf-runner" /etc/asf/runner.conf "$HARNESS_ROOT"; do
  [ "$(stat -c '%u' "$p")" = 0 ] || die "$p is not root-owned"
done
[ -z "$(find "$LIB/skel" "$HARNESS_ROOT" \( ! -user 0 -o -perm /022 \) ! -type l -print -quit)" ] || die "a harness or skeleton file is writable by others"
if [ -n "$(findmnt -rn -o FSTYPE | grep -E '^(9p|virtiofs|fuse\.sshfs|sshfs|nfs4?|cifs|vboxsf|fakeowner|osxfs)$' || true)" ]; then
  die "a host folder is mounted in the VM: remove it from vm/lima.yaml"
fi
say "users, runner, sudoers, sshd, nftables and harness are in place"
echo "ASF-PROVISION-OK $claude_version $bin"
