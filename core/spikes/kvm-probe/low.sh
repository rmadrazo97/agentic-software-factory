#!/bin/bash
# Probe only: the low findings of #368, on the runner's own Docker with a stand-in for E2B on 5008.
set -uo pipefail
bad=0
say() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; bad=1; fi; }
is() { "$@" >/dev/null 2>&1; }
fw() { sudo env "PATH=$PATH" scripts/envoy-firewall.sh "$@"; }
opts=(--uid 5990 --listen-host 10.213.77.1 --seat-port 7470)
D=/etc/systemd/system/docker.service.d
ours() { sudo nft list tables | grep -c ' asf_'; }
rst() { sudo systemctl reset-failed docker.service docker.socket; sudo systemctl restart docker; }
systemctl --version | head -1; docker --version
is docker run -d --restart unless-stopped --network host postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5 nc -lk -p 5008 -e /bin/true; say $? "the stand-in runs"

echo "== install; the old name of the drop-in goes"
sudo mkdir -p $D; printf '[Service]\nExecStartPre=/bin/false\n' | sudo tee $D/asf-host-firewall.conf >/dev/null
fw install "${opts[@]}"; say $? "install"
ls $D; [ ! -e $D/asf-host-firewall.conf ]; say $? "the old drop-in is gone"
fw check "${opts[@]}"; say $? "check"
systemctl show docker -p ExecStartPre --value
is rst; say $? "Docker restarts with the one command"; is fw check "${opts[@]}"; say $? "check after it"

echo "== 1. an ExecStartPre after ours"
printf '[Service]\nExecStartPre=/usr/sbin/nft flush ruleset\n' | sudo tee $D/override.conf >/dev/null; sudo systemctl daemon-reload
is rst; [ "$(ours)" = 3 ]; say $? "a drop-in named before ours flushes first: our tables are there"
is fw check "${opts[@]}"; say $? "and check passes"
sudo mv $D/override.conf $D/zzz-mine.conf; sudo systemctl daemon-reload
is rst; say $? "with a later name Docker starts"; echo "   our tables then: $(ours) (the gap)"
is fw install "${opts[@]}"; echo "   tables after install: $(ours)"
fw check "${opts[@]}" 2>&1 >/dev/null; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails, with the tables loaded"
printf '[Service]\nExecStartPre=\n' | sudo tee $D/zzz-mine.conf >/dev/null
fw check "${opts[@]}" 2>&1 >/dev/null; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails when a later file empties the list"
sudo rm $D/zzz-mine.conf; is fw check "${opts[@]}"; say $? "and passes without it"

echo "== 2. what Docker's log says; an install that cannot finish"
for how in "sudo truncate -s 0 /etc/asf-host-firewall.nft" "sudo sh -c 'echo broken >>/etc/asf-host-firewall.nft; sha256sum /etc/asf-host-firewall.nft >/etc/asf-host-firewall.sha256'"; do
  since=$(date '+%F %T'); sleep 1; bash -c "$how"; is rst; [ $? != 0 ]; say $? "Docker stays down after: $how"
  sudo journalctl -u docker --since "$since" --no-pager -o cat | grep -E "asf-host|envoy-firewall|rror" | sort -u | head -5
  sudo journalctl -u docker --since "$since" --no-pager -o cat | grep -q 'run scripts/envoy-firewall.sh install'; say $? "its log says what to run"
  is fw install "${opts[@]}"; is rst; say $? "and that repairs it"
done
sudo mkdir $D/zz-asf-host-firewall.conf.new
fw install "${opts[@]}" 2>&1 | tail -1; is fw install --uid 5991 "${opts[@]:2}"; [ $? != 0 ]; say $? "an install that cannot write its last file fails"
is rst; say $? "Docker still starts: nothing was half replaced"
sudo rmdir $D/zz-asf-host-firewall.conf.new; is fw install "${opts[@]}"; is fw check "${opts[@]}"; say $? "install and check"

echo "== 3. live-restore in daemon.json, Docker not restarted"
sudo test ! -e /etc/docker/daemon.json; say $? "this runner has no daemon.json"
echo '{ "live-restore": true }' | sudo tee /etc/docker/daemon.json >/dev/null
echo "   docker info says: $(docker info --format '{{.LiveRestoreEnabled}}')"
fw check "${opts[@]}" 2>&1 >/dev/null; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails"
fw install "${opts[@]}" 2>&1 | tail -2; is fw install "${opts[@]}"; say $? "install does its work, and says so in its own words"
is rst; echo "   after a Docker restart docker info says: $(docker info --format '{{.LiveRestoreEnabled}}')"
fw check "${opts[@]}" 2>&1 >/dev/null; is fw check "${opts[@]}"; [ $? != 0 ]; say $? "check fails then too"
sudo rm /etc/docker/daemon.json; is rst; is fw check "${opts[@]}"; say $? "check passes without it"

echo "== 4. remove"
for f in /etc/asf-host-firewall.nft /etc/asf-host-firewall.sha256 /etc/systemd/system/asf-host-firewall.service $D/zz-asf-host-firewall.conf; do echo half | sudo tee "$f.new" >/dev/null; done
is fw remove; say $? "remove"
left=$(sudo find /etc -name '*asf-host-firewall*'); [ -z "$left" ]; say $? "nothing is left ${left}"
is rst; say $? "Docker starts without it"
exit $bad
