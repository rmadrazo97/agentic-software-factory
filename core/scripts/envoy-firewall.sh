#!/usr/bin/env bash
# The host firewall for Envoy's user (plan-v0.6 §3.3, §11; request V6-5 §2; ahead-v06-egress §6).
# Envoy's dynamic forward proxy dials whatever DNS answers, so no config rule can refuse a listed
# name that resolves to a private address. This nftables table, keyed on Envoy's uid, can: Envoy
# may reach its resolvers on port 53 and public addresses only, never this host (the service,
# Postgres, E2B Embed), private, link-local (metadata), loopback or CGNAT ranges, or any IPv6.
# The rules are `@asf/proxy`'s (`hostFirewall`, `renderNft`): this script only prints, installs
# and checks them. Until they are in place `EnvoyRunner` refuses every start (`unguarded`), so no
# run starts.
#
#   scripts/envoy-firewall.sh print   --uid <envoy uid> [--resolv-conf <file>] [sandbox options]
#   scripts/envoy-firewall.sh install --uid <envoy uid> [--resolv-conf <file>] [sandbox options]   # root
#   scripts/envoy-firewall.sh check   --uid <envoy uid> [--gid <gid>] [--resolv-conf <file>] [sandbox options]  # root
#   scripts/envoy-firewall.sh remove                                                               # root
#   sandbox options: --listen-host <deploy.proxy.listenHost> --seat-port <deploy.proxy.seatPort>
#                    [--sandbox-if <E2B's NETWORK_VETH_PREFIX, default e2b->]
#
# A host that runs microVMs needs the sandbox options too: they add two tables. `asf_sandbox_in` is
# for what comes in from a microVM: E2B allows it the address `listenHost`, not a port, so without
# the table a microVM whose own firewall is not up yet reaches the seat listener and E2B's control
# plane there. `asf_sandbox_guard` is for who reaches a microVM and E2B: only root on this host opens
# connections into a microVM, only this host reaches E2B's ports, and no IPv6 passes either way.
#
# `install` replaces the tables (idempotent) in the running kernel and keeps them for the next boot
# (packages/proxy/src/firewall-boot.ts): a systemd unit loads them before the network is up, and
# Docker, which starts E2B by itself, loads them before each start and does not start without them.
# `check` checks both; `remove` takes both away. Re-install when the resolvers change. Needs the
# workspace built (`pnpm run build`): the rules come from packages/proxy/dist. In a network namespace
# other than the host's (a test) the tables are that namespace's own and nothing is kept.
set -euo pipefail

core_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dist="$core_dir/packages/proxy/dist/index.js"

die() { echo "envoy-firewall: $*" >&2; exit 1; }
usage() { sed -n '11,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2; }

[ $# -ge 1 ] || usage
cmd=$1
shift
uid=''
gid=''
resolv=/etc/resolv.conf
listen_host=''
seat_port=''
sandbox_if=e2b-
while [ $# -gt 0 ]; do
  case $1 in
    --uid) uid=${2:-}; shift 2 ;;
    --gid) gid=${2:-}; shift 2 ;;
    --resolv-conf) resolv=${2:-}; shift 2 ;;
    --listen-host) listen_host=${2:-}; shift 2 ;;
    --seat-port) seat_port=${2:-}; shift 2 ;;
    --sandbox-if) sandbox_if=${2:-}; shift 2 ;;
    *) usage ;;
  esac
done
[ -f "$dist" ] || die "packages/proxy is not built (run pnpm run build)"
command -v node >/dev/null 2>&1 || die "node is required"

# boot <function of firewall-boot.ts> [need-docker]: with the rules on standard input, or none to remove.
boot() {
  node --input-type=module -e '
    const [dist, what, docker] = process.argv.slice(1);
    const { readFileSync } = await import("node:fs");
    const { pathToFileURL } = await import("node:url");
    const p = await import(pathToFileURL(dist).href);
    try {
      const rules = readFileSync(0, "utf8");
      const problems = (await (rules ? p[what](rules, { docker: docker === "need-docker" }) : p[what]())) ?? [];
      for (const why of problems) console.error("envoy-firewall: " + why);
      process.exit(problems.length === 0 ? 0 : 1);
    } catch (e) { console.error("envoy-firewall: " + what + ": " + e.message); process.exit(1); }
  ' "$dist" "$@"
}
# The host's own network, as root; another namespace is somebody's test.
on_host() {
  local here host
  here=$(readlink /proc/self/ns/net) || die "cannot tell which network namespace this is"
  host=$(readlink /proc/1/ns/net) || die "cannot tell which network namespace is the host's"
  [ "$here" = "$host" ]
}
not_kept="this is not the host's network namespace: nothing is kept for a boot"

if [ "$cmd" = remove ]; then
  [ "$(id -u)" -eq 0 ] || die "remove needs root"
  [ -z "$uid$gid$listen_host$seat_port" ] || usage
  if on_host; then boot removeBoot </dev/null; fi
  for t in asf_envoy_egress asf_sandbox_in asf_sandbox_guard; do
    printf 'table inet %s\ndelete table inet %s\n' "$t" "$t" | nft -f -
  done
  echo "envoy-firewall: removed, also for the next boot: no run starts, and E2B's ports are open to the network if E2B runs"
  exit 0
fi

[[ $uid =~ ^[1-9][0-9]{0,9}$ ]] || die "--uid must be Envoy's own uid (never 0)"
[ -z "$gid" ] || [[ $gid =~ ^[1-9][0-9]{0,9}$ ]] || die "--gid must be a positive number"
[ -n "$gid" ] || gid=$uid
if [ -n "$listen_host$seat_port" ]; then
  if [ -z "$listen_host" ] || [ -z "$seat_port" ]; then die "--listen-host and --seat-port go together"; fi
fi
no_sandbox_table="the microVMs' side is not covered (--listen-host and --seat-port; core/README.md, 8.4)"
port_range=/proc/sys/net/ipv4/ip_local_port_range
need_docker=()
[ -z "$listen_host" ] || need_docker=(need-docker)

render() {
  [ -r "$resolv" ] || die "cannot read $resolv"
  node --input-type=module -e '
    const [dist, uid, resolvPath] = process.argv.slice(1);
    const { readFileSync } = await import("node:fs");
    const { pathToFileURL } = await import("node:url");
    const p = await import(pathToFileURL(dist).href);
    const resolvers = p.resolversFromResolvConf(readFileSync(resolvPath, "utf8"));
    process.stdout.write(p.renderNft(p.hostFirewall({ uid: Number(uid), resolvers })));
  ' "$dist" "$uid" "$resolv"
  [ -n "$listen_host" ] || return 0
  node --input-type=module -e '
    const [dist, listenHost, seatPort, interfacePrefix, range] = process.argv.slice(1);
    const { readFileSync } = await import("node:fs");
    const { pathToFileURL } = await import("node:url");
    const p = await import(pathToFileURL(dist).href);
    const ports = p.parsePortRange(readFileSync(range, "utf8"));
    process.stdout.write(p.renderSandboxNft(p.sandboxFirewall({ listenHost, seatPort: Number(seatPort), ports, interfacePrefix })));
    process.stdout.write(p.renderSandboxGuardNft(p.sandboxGuard({ interfacePrefix })));
  ' "$dist" "$listen_host" "$seat_port" "$sandbox_if" "$port_range"
}

case $cmd in
  print)
    render
    ;;
  install)
    [ "$(id -u)" -eq 0 ] || die "install needs root"
    command -v nft >/dev/null 2>&1 || die "nft is required (apt-get install nftables)"
    [ "$uid" != "$(id -u)" ] || die "Envoy's uid must not be this user's"
    rules=$(set -e; render)
    if [ -z "$listen_host" ]; then
      there=$(nft list tables)
      if on_host && [ -f /etc/asf-host-firewall.nft ]; then there+=$(</etc/asf-host-firewall.nft); fi
      [[ $there != *asf_sandbox_* ]] \
        || die "this host has the microVM tables: pass --listen-host and --seat-port (or run remove first), or the next boot loses them"
    fi
    printf '%s\n' "$rules" | nft -f -
    echo "envoy-firewall: installed for uid $uid"
    if [ -n "$listen_host" ]; then
      echo "envoy-firewall: installed for microVMs ($sandbox_if*) towards $listen_host, and around them"
      echo "envoy-firewall: note: a connection into a microVM that was open before stays open; if E2B ran without these tables, restart it"
    else
      echo "envoy-firewall: note: $no_sandbox_table"
    fi
    if ! on_host; then
      echo "envoy-firewall: note: $not_kept"
      exit 0
    fi
    [ -d /run/systemd/system ] || die "the tables are loaded, but systemd does not run here: a boot would lose them"
    [ -x /usr/sbin/nft ] || die "the tables are loaded, but /usr/sbin/nft is missing: a boot would lose them"
    printf '%s\n' "$rules" | boot installBoot
    printf '%s\n' "$rules" | boot bootProblems "${need_docker[@]}"
    echo "envoy-firewall: kept for the next boot: loaded before the network, and before each start of Docker"
    # The tables are kept with it on too, so it does not fail the install; `check` does fail.
    if [ -n "$listen_host" ]; then printf '%s\n' "$rules" | boot liveRestoreProblems || true; fi
    ;;
  check)
    [ "$(id -u)" -eq 0 ] || die "check needs root (it connects as uid $uid)"
    command -v nft >/dev/null 2>&1 || die "nft is required (apt-get install nftables)"
    [ -r "$resolv" ] || die "cannot read $resolv"
    rules=$(set -e; render)
    # Review m4: the probe (uid cannot reach this host), and the installed table must be exactly
    # the generated one for this uid and these resolvers (a stale or partial table fails).
    node --input-type=module -e '
      const [dist, uid, gid, resolvPath] = process.argv.slice(1);
      const { readFileSync } = await import("node:fs");
      const { pathToFileURL } = await import("node:url");
      const p = await import(pathToFileURL(dist).href);
      const r = await p.probeHostFirewall({ uid: Number(uid), gid: Number(gid) });
      if (!r.ok) { console.error("envoy-firewall: NOT in place: " + r.reason); process.exit(1); }
      const resolvers = p.resolversFromResolvConf(readFileSync(resolvPath, "utf8"));
      const t = await p.checkHostFirewallTable({ uid: Number(uid), resolvers });
      if (!t.ok) { console.error("envoy-firewall: the table is not the generated one: " + t.reason); process.exit(1); }
      console.log("envoy-firewall: ok: uid " + uid + " cannot reach this host; the table is the generated one");
    ' "$dist" "$uid" "$gid" "$resolv"
    if on_host; then
      printf '%s\n' "$rules" | boot bootProblems "${need_docker[@]}"
      if [ -n "$listen_host" ]; then printf '%s\n' "$rules" | boot liveRestoreProblems; fi
      echo "envoy-firewall: ok: a boot loads the same tables before the network is up, and Docker does not start without them"
    else
      echo "envoy-firewall: note: $not_kept"
    fi
    if [ -z "$listen_host" ]; then
      echo "envoy-firewall: note: $no_sandbox_table"
      exit 0
    fi
    node --input-type=module -e '
      const [dist, listenHost, seatPort, interfacePrefix, range] = process.argv.slice(1);
      const { readFileSync } = await import("node:fs");
      const { networkInterfaces } = await import("node:os");
      const { pathToFileURL } = await import("node:url");
      const p = await import(pathToFileURL(dist).href);
      const ports = p.parsePortRange(readFileSync(range, "utf8"));
      const t = await p.checkSandboxFirewallTable({ listenHost, seatPort: Number(seatPort), ports, interfacePrefix });
      if (!t.ok) { console.error("envoy-firewall: the microVM table is not the generated one: " + t.reason); process.exit(1); }
      console.log("envoy-firewall: ok: a microVM reaches " + listenHost + " on TCP " + ports.first + "-" + ports.last + " only");
      const g = await p.checkSandboxGuardTable({ interfacePrefix });
      if (!g.ok) { console.error("envoy-firewall: the table around the microVMs is not the generated one: " + g.reason); process.exit(1); }
      console.log("envoy-firewall: ok: only root on this host reaches a microVM, and only this host reaches the ports of E2B");
      // The tables match by name: a wrong prefix would match nothing and look fine.
      if (!Object.keys(networkInterfaces()).some((n) => n.startsWith(interfacePrefix)))
        console.log("envoy-firewall: note: no interface is named " + interfacePrefix + "* now; is E2B running, and is this its prefix?");
    ' "$dist" "$listen_host" "$seat_port" "$sandbox_if" "$port_range"
    ;;
  *) usage ;;
esac
