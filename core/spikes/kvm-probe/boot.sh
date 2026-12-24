#!/bin/bash
# Probe only: Docker restarted with our tables gone, then with rules that cannot be loaded, on a
# runner with a live E2B Embed. Run as the runner's user from core/. FW: the script's options.
set -uo pipefail
bad=0
say() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; bad=1; fi; }
is() { "$@" >/dev/null 2>&1; }
fw() { sudo env "PATH=$PATH" scripts/envoy-firewall.sh "$@"; }
# shellcheck disable=SC2206
opts=($FW)
ours() { sudo nft list tables | grep -c ' asf_'; }
others() { sudo nft list tables | grep -v ' asf_' | sort; }
open_ports() { sudo ss -ltnH | grep -cE ':(3000|3002|5007|5008|5009|5010) '; }
healthy() { for _ in $(seq 120); do is curl -sf -m 2 http://127.0.0.1:3000/health && return 0; sleep 1; done; return 1; }

echo "== 0. as installed"
is fw install "${opts[@]}"
sudo systemd-analyze verify asf-host-firewall.service docker.service; say $? "systemd-analyze verify"
fw check "${opts[@]}" | tee /tmp/check0; [ "$(grep -c 'envoy-firewall: ok' /tmp/check0)" = 4 ]; say $? "check says ok four times"
systemctl show docker.service -p ExecStartPre -p Wants -p After | tr ' ' '\n' | grep -E 'asf-host|argv'

echo "== 1. our tables deleted, Docker restarted; nothing else is run"
for t in asf_envoy_egress asf_sandbox_in asf_sandbox_guard; do sudo nft delete table inet $t; done
[ "$(ours)" = 0 ]; say $? "our tables are gone"
others >/tmp/o1
is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails without them"
sudo systemctl restart docker; say $? "Docker restarts"
healthy; say $? "E2B came up by itself"
fw check "${opts[@]}" >/tmp/check1; r=$?; cat /tmp/check1; say $r "check, with no install run"
sudo nft -f /opt/conformance/conf/envoy.nft
sudo -E env "PATH=$PATH" ASF_CONFORMANCE_CONFIG=/opt/conformance/conf/service.yaml ASF_CONFORMANCE_PROBES=/opt/conformance/conf/probes.json \
  pnpm exec vitest run --config vitest.workspace.ts --project @asf/service packages/service/src/conformance.real.test.ts -t 'from outside,' --reporter=verbose >/tmp/out1 2>&1; r=$?
grep -E 'outside,|Tests |Error' /tmp/out1; say $r "the three outside cases"

echo "== 2. rules that cannot be loaded, Docker restarted"
others >/tmp/o2
echo broken | sudo tee -a /etc/asf-host-firewall.nft >/dev/null
is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails on the changed file"
sudo systemctl restart docker; [ $? != 0 ]; say $? "Docker refuses to start"
sleep 15
[ "$(systemctl is-active docker)" != active ]; say $? "Docker stays down ($(systemctl is-active docker), $(systemctl show docker -p Result --value))"
[ "$(open_ports)" = 0 ]; say $? "no port of E2B is open"
is timeout 3 bash -c 'exec 3<>/dev/tcp/10.213.77.2/22'; say $? "ssh answers"
is curl -sf -m 10 https://github.com -o /dev/null; say $? "the network works"
is diff /tmp/o2 <(others); say $? "every other table is still there"
[ "$(ours)" = 3 ]; say $? "a failed load leaves our loaded tables as they were"
is docker ps; [ $? != 0 ]; say $? "a docker command (its socket) does not start it either"
[ "$(systemctl is-active docker)" != active ]; say $? "and it is still down"

echo "== 3. install repairs it"
is fw install "${opts[@]}"; say $? "install"
sudo systemctl reset-failed docker.service docker.socket; sudo systemctl start docker; say $? "Docker starts"
healthy; say $? "E2B came up by itself"

echo "== 3a. files that nft alone would take, or not; our tables deleted before each start"
F=/etc/asf-host-firewall.nft
sudo cp $F /tmp/whole.nft
line() { sudo grep -n "$1" /tmp/whole.nft | sed -n "${2}p" | cut -d: -f1; }
guard=$(line '^table inet asf_sandbox_guard' 1); second=$(line '^table inet asf_' 3); rule=$(line 'iifname "e2b-\*".*accept' 1)
[ -n "$guard" ] && [ -n "$second" ] && [ -n "$rule" ]; say $? "cut points: lines $second, $guard, $rule"
cut_to() { sudo head -n "$1" /tmp/whole.nft | sudo tee $F >/dev/null; }
try() {
  for t in asf_envoy_egress asf_sandbox_in asf_sandbox_guard; do sudo nft delete table inet $t 2>/dev/null; done
  if sudo nft -c -f $F 2>/dev/null; then echo "   ($1: nft alone takes it)"; else echo "   ($1: nft alone refuses it)"; fi
  is sudo systemctl restart docker; [ $? != 0 ]; say $? "$1: Docker refuses to start"
  sleep 8; [ "$(systemctl is-active docker)" != active ] && [ "$(open_ports)" = 0 ]; say $? "$1: it stays down, and no port of E2B is open"
  is fw install "${opts[@]}"; say $? "$1: install"
  sudo systemctl reset-failed docker.service docker.socket; is sudo systemctl start docker; say $? "$1: Docker starts again"
  is fw check "${opts[@]}"; say $? "$1: check"
}
sudo truncate -s 0 $F; try "an empty file"
cut_to $((second - 1)); try "cut after the first table"
cut_to "$guard"; try "cut after the last table's name (nft would make it empty)"
cut_to "$rule"; try "cut between two rules"
sudo sed "${rule}d" /tmp/whole.nft | sudo tee $F >/dev/null; try "one rule missing"
sudo truncate -s 0 /etc/asf-host-firewall.sha256; try "an empty checksum file"
sudo sh -c "head -n $((guard - 1)) /tmp/whole.nft >$F; sha256sum $F >/etc/asf-host-firewall.sha256"; try "the last table missing, with a checksum that fits"
healthy; say $? "E2B came up by itself"

echo "== 3c. live-restore, a drop-in in a new folder, a remove that stops half way"
cfg=/etc/docker/daemon.json; sudo cp $cfg /tmp/daemon.json 2>/dev/null || echo '{}' | sudo tee /tmp/daemon.json >/dev/null
sudo node -e 'const f=require("fs");f.writeFileSync("/etc/docker/daemon.json",JSON.stringify({...JSON.parse(f.readFileSync("/tmp/daemon.json","utf8")),"live-restore":true}))'
sudo systemctl reload docker; sleep 2; fw check "${opts[@]}" 2>&1 >/dev/null; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails with live-restore on"
sudo cp /tmp/daemon.json $cfg; sudo systemctl reload docker; sleep 2; echo "   the key taken out and Docker reloaded: live-restore is $(sudo docker info --format '{{.LiveRestoreEnabled}}')"
sudo systemctl restart docker; healthy; echo "   Docker restarted: $(sudo docker info --format '{{.LiveRestoreEnabled}}')"; is fw check "${opts[@]}"; say $? "and passes with it off"
sudo mkdir -p /etc/systemd/system/asf-host-firewall.service.d; printf '[Service]\nExecStart=\nExecStart=/bin/true\n' | sudo tee /etc/systemd/system/asf-host-firewall.service.d/x.conf >/dev/null
echo "   NeedDaemonReload says: $(systemctl show asf-host-firewall -p NeedDaemonReload --value)"
fw check "${opts[@]}" 2>&1 >/dev/null; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check finds a drop-in systemd had not read"
sudo rm -r /etc/systemd/system/asf-host-firewall.service.d; is fw check "${opts[@]}"; say $? "and passes without it"

echo "== 3b. a dormant table; a late install and E2B restarted"
sudo nft add table inet asf_sandbox_guard '{ flags dormant; }'; fw check "${opts[@]}" 2>&1 | tail -1; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails on a dormant table"
is fw install "${opts[@]}"; is fw check "${opts[@]}"; say $? "install wakes it"
fw install --uid 4999999999 --listen-host 10.213.77.1 --seat-port 7470 2>&1 | tail -1; is fw install --uid 4999999999 --listen-host 10.213.77.1 --seat-port 7470; [ $? != 0 ]; say $? "install with rules that cannot be made fails"

echo "== 4. check notices; install without the microVM options refuses; remove"
sudo systemctl disable --quiet asf-host-firewall; fw check "${opts[@]}" 2>&1 >/dev/null | tail -1; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails when the unit is disabled"
sudo rm /etc/systemd/system/docker.service.d/asf-host-firewall.conf; sudo systemctl daemon-reload; fw check "${opts[@]}" 2>&1 >/dev/null; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails without the drop-in"
fw install --uid "$ENVOY_UID"; [ $? != 0 ]; say $? "install without the microVM options refuses"
since=$(systemctl show docker -p ActiveEnterTimestampMonotonic --value)
fw remove; say $? "remove"
[ "$(ours)" = 0 ] && ! ls /etc/asf-host-firewall.nft /etc/systemd/system/asf-host-firewall.service /etc/asf-host-firewall.sha256 /etc/systemd/system/docker.service.d/asf-host-firewall.conf 2>/dev/null; say $? "nothing is left"
is diff /tmp/o2 <(others); say $? "every other table is still there"
is fw remove; say $? "remove again"
fw install "${opts[@]}"; say $? "install again"
[ "$since" = "$(systemctl show docker -p ActiveEnterTimestampMonotonic --value)" ]; say $? "neither remove nor install restarted Docker"
is fw check "${opts[@]}"; say $? "check"
sudo nft -f /opt/conformance/conf/envoy.nft
exit $bad
