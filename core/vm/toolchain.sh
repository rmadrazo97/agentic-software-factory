#!/bin/bash
# toolchain.sh: the PoC VM's toolchains (AU-7, plan-autonomy §3; issue #5).
#
#   bash toolchain.sh plan  --src <folder> [--arch x86_64|aarch64]   check and print; changes nothing
#   bash toolchain.sh apply --src <folder>                           as root in the VM: install
#
# <folder> holds toolchains.lock (the pinned checksum table, vm/toolchains.lock) and
# toolchains.env, key=value lines, parsed and never sourced:
#   node=<major>|default     a Node major the table pins (default: the one recorded, else 24)
#   rust=<x.y.z>             optional: an exact Rust release
#   rust_components=<a,b>    optional: clippy, rustfmt, rust-src
#   packages=<a,b>           optional: Ubuntu packages by plain name
#
# provision.sh runs `apply` with node=default (Node 24 LTS and corepack on every VM);
# `factory vm toolchain sync` (poc.sh toolchain-sync) streams this folder in with what the apps
# declare. Safety:
# - Nothing is downloaded that the table does not pin, and every download's SHA-256 is checked
#   before it is unpacked or run. A version the table does not list is refused, never fetched
#   unchecked. rustup-init is run only after its check; rustup then checks every component against
#   the channel manifest's hashes, over HTTPS.
# - Apt packages come only from the `packages` line, each a plain Debian name (never an option, a
#   version or a path), from the VM's signed Ubuntu archive.
# - Everything is root-owned under /opt/asf/toolchains and read-only to the run user; the binaries
#   are linked into /usr/local/bin, which the step's PATH (/usr/local/bin:/usr/bin:/bin) reads
#   first. Cargo runs straight from the toolchain (no rustup proxy), so a repo's
#   rust-toolchain.toml cannot switch the VM's Rust.
# - A sync never uninstalls: the manifest (/etc/asf/toolchains) records what is installed.
#
# Prints `ASF-TOOLCHAIN-OK node <version> rust <version|->` as its last line on success.
# Runs in the VM's bash (Ubuntu 24.04); `plan` also runs on a developer's Linux for the tests.
set -euo pipefail
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH LC_ALL=C DEBIAN_FRONTEND=noninteractive
umask 022

readonly DEFAULT_NODE_MAJOR=24 # VM_DEFAULT_NODE_MAJOR in @asf/api (a test holds them equal)
readonly ROOT=/opt/asf/toolchains
readonly NODE_ROOT=$ROOT/node RUSTUP_HOME_DIR=$ROOT/rustup CARGO_HOME_DIR=$ROOT/cargo INIT_ROOT=$ROOT/rustup-init
readonly BIN=/usr/local/bin
readonly MANIFEST=/etc/asf/toolchains
readonly WORK=/var/lib/asf-toolchain
readonly LOCK_FILE=/run/asf-toolchain.lock
readonly VERSION_RE='^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$'
readonly PACKAGE_RE='^[a-z0-9][a-z0-9+.-]{0,61}[a-z0-9]$' # APT_PACKAGE_RE in @asf/api (a test holds them equal)
readonly SHA_RE='^[0-9a-f]{64}$'
readonly PACKAGES_MAX=64
readonly NODE_LINKS=(node npm npx corepack)

say() { printf 'toolchain: %s\n' "$*"; }
die() {
  printf 'toolchain: error: %s\n' "$*" >&2
  exit 1
}

# ---- arguments ----
MODE=${1:-}
[ "$#" -gt 0 ] && shift
case $MODE in
  plan | apply) ;;
  *) die "usage: toolchain.sh plan|apply --src <folder> [--arch x86_64|aarch64]" ;;
esac
SRC=''
ARCH=''
while [ "$#" -gt 0 ]; do
  case $1 in
    --src)
      SRC=${2:-}
      shift 2
      ;;
    --arch)
      [ "$MODE" = plan ] || die "--arch is for plan only (apply reads the machine's)"
      ARCH=${2:-}
      shift 2
      ;;
    *) die "unknown argument: $1" ;;
  esac
done
if [ -z "$SRC" ] || [ ! -d "$SRC" ]; then die "--src <folder> is required"; fi
[ -f "$SRC/toolchains.lock" ] || die "missing toolchains.lock"
[ -f "$SRC/toolchains.env" ] || die "missing toolchains.env"
[ -n "$ARCH" ] || ARCH=$(uname -m)
case $ARCH in
  x86_64)
    NODE_ARCH=x64
    TRIPLE=x86_64-unknown-linux-gnu
    ;;
  aarch64 | arm64)
    ARCH=aarch64
    NODE_ARCH=arm64
    TRIPLE=aarch64-unknown-linux-gnu
    ;;
  *) die "unsupported machine: $ARCH (x86_64 or aarch64)" ;;
esac

# ---- the pinned table: every line checked, never sourced ----
LOCK_KIND=()
LOCK_VER=()
LOCK_ARCH=()
LOCK_SHA=()
n=0
while IFS= read -r line || [ -n "$line" ]; do
  n=$((n + 1))
  line=${line%$'\r'}
  [[ $line =~ ^[[:space:]]*(#.*)?$ ]] && continue
  [[ $line =~ ^(node|rustup)[[:space:]]+([0-9.]+)[[:space:]]+(x86_64|aarch64)[[:space:]]+([0-9a-f]+)[[:space:]]*$ ]] ||
    die "toolchains.lock line $n is not '<node|rustup> <x.y.z> <x86_64|aarch64> <sha256>'"
  k=${BASH_REMATCH[1]} v=${BASH_REMATCH[2]} a=${BASH_REMATCH[3]} h=${BASH_REMATCH[4]}
  [[ $v =~ $VERSION_RE ]] || die "toolchains.lock line $n: bad version"
  [[ $h =~ $SHA_RE ]] || die "toolchains.lock line $n: bad sha256"
  LOCK_KIND+=("$k")
  LOCK_VER+=("$v")
  LOCK_ARCH+=("$a")
  LOCK_SHA+=("$h")
done <"$SRC/toolchains.lock"

# lock_find <kind> <version prefix>: prints "<version> <sha256>" of the one entry for this machine,
# or fails when there is none or more than one.
lock_find() {
  local kind=$1 prefix=$2 i found=''
  for i in "${!LOCK_KIND[@]}"; do
    if [ "${LOCK_KIND[$i]}" != "$kind" ] || [ "${LOCK_ARCH[$i]}" != "$ARCH" ]; then continue; fi
    [[ ${LOCK_VER[$i]} == "$prefix"* ]] || continue
    [ -z "$found" ] || return 1
    found="${LOCK_VER[$i]} ${LOCK_SHA[$i]}"
  done
  [ -n "$found" ] || return 1
  printf '%s\n' "$found"
}

# ---- the request: every value matches its own pattern ----
req_node='' req_rust='' req_components='' req_packages=''
seen=' '
while IFS= read -r line || [ -n "$line" ]; do
  [[ $line =~ ^[[:space:]]*(#.*)?$ ]] && continue
  [[ $line =~ ^([a-z_]+)=([A-Za-z0-9.,+-]*)$ ]] || die "bad toolchains.env line"
  key=${BASH_REMATCH[1]}
  val=${BASH_REMATCH[2]}
  [[ $seen != *" $key "* ]] || die "toolchains.env sets $key twice"
  seen="$seen$key "
  case $key in
    node) req_node=$val ;;
    rust) req_rust=$val ;;
    rust_components) req_components=$val ;;
    packages) req_packages=$val ;;
    *) die "unknown toolchains.env key: $key" ;;
  esac
done <"$SRC/toolchains.env"

if [ "$req_node" = default ] || [ -z "$req_node" ]; then
  req_node=$DEFAULT_NODE_MAJOR
  if [ -f "$MANIFEST" ]; then
    rec=$(sed -n 's/^node \([0-9]*\)\..*$/\1/p' "$MANIFEST" | head -n 1)
    if [[ $rec =~ ^[1-9][0-9]?$ ]] && lock_find node "$rec." >/dev/null; then req_node=$rec; fi
  fi
fi
[[ $req_node =~ ^[1-9][0-9]?$ ]] || die "node must be a major (e.g. 24)"
node_pin=$(lock_find node "$req_node.") ||
  die "Node $req_node has no single pinned checksum for $ARCH in toolchains.lock: refused (nothing is downloaded unchecked)"
NODE_VER=${node_pin%% *}
NODE_SHA=${node_pin##* }
NODE_URL="https://nodejs.org/dist/v$NODE_VER/node-v$NODE_VER-linux-$NODE_ARCH.tar.xz"

RUST_VER=''
COMPONENTS=()
RUSTUP_VER='' RUSTUP_SHA='' RUSTUP_URL=''
if [ -n "$req_rust" ]; then
  [[ $req_rust =~ $VERSION_RE ]] || die "rust must be an exact release (e.g. 1.91.1)"
  RUST_VER=$req_rust
  rustup_pin=$(lock_find rustup '') ||
    die "rustup-init has no single pinned checksum for $ARCH in toolchains.lock: refused (nothing is downloaded unchecked)"
  RUSTUP_VER=${rustup_pin%% *}
  RUSTUP_SHA=${rustup_pin##* }
  RUSTUP_URL="https://static.rust-lang.org/rustup/archive/$RUSTUP_VER/$TRIPLE/rustup-init"
fi
if [ -n "$req_components" ]; then
  [ -n "$RUST_VER" ] || die "rust_components needs rust"
  IFS=, read -r -a parts <<<"$req_components"
  for c in "${parts[@]}"; do
    case $c in
      clippy | rustfmt | rust-src) COMPONENTS+=("$c") ;;
      *) die "unknown rust component: $c" ;;
    esac
  done
fi
PACKAGES=()
if [ -n "$req_packages" ]; then
  IFS=, read -r -a parts <<<"$req_packages"
  for p in "${parts[@]}"; do
    [[ $p =~ $PACKAGE_RE ]] || die "not a plain Ubuntu package name: $p"
    PACKAGES+=("$p")
  done
  [ "${#PACKAGES[@]}" -le "$PACKAGES_MAX" ] || die "at most $PACKAGES_MAX packages"
fi

if [ "$MODE" = plan ]; then
  printf 'node %s %s %s %s\n' "$NODE_VER" "$ARCH" "$NODE_SHA" "$NODE_URL"
  if [ -n "$RUST_VER" ]; then
    printf 'rustup %s %s %s %s\n' "$RUSTUP_VER" "$ARCH" "$RUSTUP_SHA" "$RUSTUP_URL"
    comps=$(
      IFS=,
      printf '%s' "${COMPONENTS[*]-}"
    )
    printf 'rust %s components %s\n' "$RUST_VER" "${comps:--}"
  fi
  printf 'apt %s\n' "${PACKAGES[*]:--}"
  exit 0
fi

# ---- apply (root, in the VM) ----
[ "$(id -u)" -eq 0 ] || die "apply runs as root"
exec 8>"$LOCK_FILE"
flock -w 600 8 || die "another toolchain sync is running"
install -d -m 0755 -o root -g root "$ROOT" "$NODE_ROOT" /etc/asf
rm -rf "$WORK"
install -d -m 0700 -o root -g root "$WORK"
trap 'rm -rf "$WORK"' EXIT

for t in curl sha256sum tar xz; do command -v "$t" >/dev/null 2>&1 || die "missing $t"; done

# fetch <url> <dest> <sha256>: an HTTPS download that is removed unless its SHA-256 matches.
fetch() {
  local url=$1 dest=$2 want=$3 got
  rm -f "$dest"
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 -o "$dest" "$url" || die "download failed: $url"
  got=$(sha256sum "$dest" | cut -d ' ' -f 1)
  if [ "$got" != "$want" ]; then
    rm -f "$dest"
    die "checksum mismatch for $url: refused (want $want, got $got)"
  fi
}

# link <target> <name>: /usr/local/bin/<name> -> <target>, replacing only a link (never a file).
link() {
  local target=$1 name=$2
  if [ -e "$BIN/$name" ] && [ ! -L "$BIN/$name" ]; then die "$BIN/$name is not a link: remove it first"; fi
  ln -sfn "$target" "$BIN/$name"
}

# -- Node --
ndir=$NODE_ROOT/$NODE_VER
if [ ! -x "$ndir/bin/node" ] || [ "$("$ndir/bin/node" --version 2>/dev/null || true)" != "v$NODE_VER" ]; then
  say "installing Node $NODE_VER ($ARCH)"
  fetch "$NODE_URL" "$WORK/node.tar.xz" "$NODE_SHA"
  rm -rf "$ndir.partial"
  install -d -m 0755 -o root -g root "$ndir.partial"
  tar -xJf "$WORK/node.tar.xz" -C "$ndir.partial" --strip-components=1 --no-same-owner --no-same-permissions
  rm -rf "$ndir"
  mv "$ndir.partial" "$ndir"
fi
chown -R root:root "$ndir"
chmod -R go-w "$ndir"
for b in "${NODE_LINKS[@]}"; do link "$ndir/bin/$b" "$b"; done
# corepack: pnpm and yarn as the project's packageManager pins them, fetched by the run user into
# its own home on first use (corepack checks their signatures).
env -i PATH="$BIN:/usr/bin:/bin" HOME=/root "$ndir/bin/corepack" enable --install-directory "$BIN" ||
  die "corepack enable failed"
got=$(env -i PATH="$BIN:/usr/bin:/bin" "$BIN/node" --version 2>/dev/null || true)
[ "$got" = "v$NODE_VER" ] || die "node --version printed '$got', expected v$NODE_VER"
for old in "$NODE_ROOT"/*; do
  [ "$old" = "$ndir" ] || [ ! -d "$old" ] || rm -rf "$old"
done

# -- Rust --
if [ -n "$RUST_VER" ]; then
  # Rust links with the system C toolchain; most native crates need pkg-config.
  PACKAGES+=(build-essential pkg-config)
  init=$INIT_ROOT/$RUSTUP_VER/rustup-init
  if [ ! -x "$init" ] || [ "$(sha256sum "$init" | cut -d ' ' -f 1)" != "$RUSTUP_SHA" ]; then
    say "fetching rustup-init $RUSTUP_VER"
    fetch "$RUSTUP_URL" "$WORK/rustup-init" "$RUSTUP_SHA"
    install -d -m 0755 -o root -g root "$INIT_ROOT/$RUSTUP_VER"
    install -m 0755 -o root -g root "$WORK/rustup-init" "$init"
  fi
  renv=(env -i PATH="$CARGO_HOME_DIR/bin:/usr/bin:/bin" HOME=/root RUSTUP_HOME="$RUSTUP_HOME_DIR"
    CARGO_HOME="$CARGO_HOME_DIR" RUSTUP_INIT_SKIP_PATH_CHECK=yes)
  if [ ! -x "$CARGO_HOME_DIR/bin/rustup" ]; then
    say "installing rustup $RUSTUP_VER"
    "${renv[@]}" "$init" -y --no-modify-path --profile minimal --default-toolchain none >/dev/null ||
      die "rustup-init failed"
  fi
  cargs=()
  for c in "${COMPONENTS[@]}"; do cargs+=(--component "$c"); done
  say "installing Rust $RUST_VER${COMPONENTS[*]:+ with ${COMPONENTS[*]}}"
  "${renv[@]}" "$CARGO_HOME_DIR/bin/rustup" toolchain install "$RUST_VER" --profile minimal --no-self-update \
    "${cargs[@]}" >/dev/null || die "rustup toolchain install $RUST_VER failed"
  tc=$RUSTUP_HOME_DIR/toolchains/$RUST_VER-$TRIPLE
  if [ ! -x "$tc/bin/rustc" ] || [ ! -x "$tc/bin/cargo" ]; then die "no rustc or cargo in $tc"; fi
  got=$("$tc/bin/rustc" --version 2>/dev/null || true)
  [[ $got == "rustc $RUST_VER "* || $got == "rustc $RUST_VER" ]] || die "rustc --version printed '$got'"
  chown -R root:root "$ROOT"
  chmod -R go-w "$ROOT"
  # Drop the links of an earlier Rust, then link this toolchain's binaries.
  for l in "$BIN"/*; do
    [ -L "$l" ] || continue
    case $(readlink "$l") in "$RUSTUP_HOME_DIR/toolchains/"*) rm -f "$l" ;; esac
  done
  for b in "$tc"/bin/*; do
    name=${b##*/}
    [[ $name =~ ^[a-z][a-z0-9_-]{0,63}$ ]] || continue
    link "$b" "$name"
  done
fi

# -- apt packages (the VM's signed Ubuntu archive) --
if [ "${#PACKAGES[@]}" -gt 0 ]; then
  need=()
  for p in "${PACKAGES[@]}"; do
    dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q 'install ok installed' || need+=("$p")
  done
  if [ "${#need[@]}" -gt 0 ]; then
    say "installing ${need[*]}"
    apt-get update -qq
    apt-get install -y -qq --no-install-recommends "${need[@]}" >/dev/null || die "apt-get install failed"
  fi
fi

# -- the manifest: what is installed (a sync never uninstalls) --
rec_rust='' rec_packages=''
if [ -f "$MANIFEST" ]; then
  rec_rust=$(sed -n 's/^rust \([0-9.]*\)$/\1/p' "$MANIFEST" | head -n 1)
  rec_packages=$(sed -n 's/^packages \(.*\)$/\1/p' "$MANIFEST" | head -n 1)
fi
[ -z "$RUST_VER" ] || rec_rust=$RUST_VER
read -r -a recorded <<<"$rec_packages"
all=$(printf '%s\n' "${recorded[@]}" "${PACKAGES[@]}" | grep -E "$PACKAGE_RE" | sort -u | tr '\n' ' ' || true)
{
  printf '# Written by vm/toolchain.sh (AU-7). What the VM holds for the run user.\n'
  printf 'node %s\n' "$NODE_VER"
  [ -z "$rec_rust" ] || printf 'rust %s\n' "$rec_rust"
  [ -z "${all// /}" ] || printf 'packages %s\n' "${all% }"
} >"$MANIFEST.new"
chown root:root "$MANIFEST.new"
chmod 0644 "$MANIFEST.new"
mv -f "$MANIFEST.new" "$MANIFEST"

say "node $NODE_VER${rec_rust:+, rust $rec_rust}${all:+, packages $all}"
echo "ASF-TOOLCHAIN-OK node $NODE_VER rust ${rec_rust:--}"
