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
is timeout 3 bash -c 'exec 3<>/dev/tcp/10.0.0.2/22'; say $? "ssh answers"
is curl -sf -m 10 https://github.com -o /dev/null; say $? "the network works"
is diff /tmp/o2 <(others); say $? "every other table is still there"
[ "$(ours)" = 3 ]; say $? "a failed load leaves our loaded tables as they were"
is docker ps; [ $? != 0 ]; say $? "a docker command (its socket) does not start it either"
[ "$(systemctl is-active docker)" != active ]; say $? "and it is still down"

echo "== 3. install repairs it"
is fw install "${opts[@]}"; say $? "install"
sudo systemctl reset-failed docker.service docker.socket; sudo systemctl start docker; say $? "Docker starts"
healthy; say $? "E2B came up by itself"

echo "== 3b. a dormant table; a late install and E2B restarted"
sudo nft add table inet asf_sandbox_guard '{ flags dormant; }'; fw check "${opts[@]}" 2>&1 | tail -1; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails on a dormant table"
is fw install "${opts[@]}"; is fw check "${opts[@]}"; say $? "install wakes it"
fw install --uid 4999999999 --listen-host 10.0.0.1 --seat-port 7470 2>&1 | tail -1; is fw install --uid 4999999999 --listen-host 10.0.0.1 --seat-port 7470; [ $? != 0 ]; say $? "install with rules that cannot be made fails"

echo "== 4. check notices; install without the microVM options refuses; remove"
sudo systemctl disable --quiet asf-host-firewall; fw check "${opts[@]}" 2>&1 >/dev/null | tail -1; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails when the unit is disabled"
sudo rm /etc/systemd/system/docker.service.d/asf-host-firewall.conf; sudo systemctl daemon-reload; fw check "${opts[@]}" 2>&1 >/dev/null; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails without the drop-in"
fw install --uid "$ENVOY_UID"; [ $? != 0 ]; say $? "install without the microVM options refuses"
since=$(systemctl show docker -p ActiveEnterTimestampMonotonic --value)
fw remove; say $? "remove"
[ "$(ours)" = 0 ] && ! ls /etc/asf-host-firewall.nft /etc/systemd/system/asf-host-firewall.service /etc/systemd/system/docker.service.d/asf-host-firewall.conf 2>/dev/null; say $? "nothing is left"
is diff /tmp/o2 <(others); say $? "every other table is still there"
is fw remove; say $? "remove again"
fw install "${opts[@]}"; say $? "install again"
[ "$since" = "$(systemctl show docker -p ActiveEnterTimestampMonotonic --value)" ]; say $? "neither remove nor install restarted Docker"
is fw check "${opts[@]}"; say $? "check"
sudo nft -f /opt/conformance/conf/envoy.nft
exit $bad
