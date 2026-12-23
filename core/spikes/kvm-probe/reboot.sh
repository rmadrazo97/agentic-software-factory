#!/bin/bash
# Probe only: a real reboot, of an Ubuntu 24.04 machine in KVM on the runner. Docker there has one
# container on the host network that starts by itself and listens on 5008, in E2B's place. The runner
# is the other machine: it tries 5008 about every 20 ms from before each reboot until after it.
set -uo pipefail
bad=0
say() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; bad=1; fi; }
W=/tmp/vm; mkdir -p $W; cd $W || exit 1
IP=192.168.77.2
BASE=https://cloud-images.ubuntu.com/releases/noble/release-20261213/ubuntu-24.04-server-cloudimg-amd64.img
curl -fsSL -o base.img $BASE
echo "ce8aacfc51dca2628edf87901336f21d0443bb9961d8523e727f33d76c2c77e2  base.img" | sha256sum -c - || exit 1
sudo apt-get update -q >/dev/null; sudo apt-get install -yq qemu-system-x86 qemu-utils cloud-image-utils >/dev/null 2>&1 || exit 1
qemu-img create -q -f qcow2 -b base.img -F qcow2 disk.img 20G
ssh-keygen -q -t ed25519 -N '' -f key
cat >user-data <<U
#cloud-config
ssh_authorized_keys: ["$(cat key.pub)"]
U
echo 'instance-id: asf' >meta-data
cat >network <<N
version: 2
ethernets:
  nic: {match: {macaddress: "52:54:00:12:34:56"}, addresses: [$IP/24], routes: [{to: default, via: 192.168.77.1}], nameservers: {addresses: [1.1.1.1, 8.8.8.8]}}
N
cloud-localds -N network seed.img user-data meta-data
# The built workspace and this runner's node, on a disk of their own.
mkdir -p tree/bin; cp "$(command -v node)" tree/bin/; cp -a "$CORE" tree/core
mke2fs -q -t ext4 -d tree tree.img 6G || exit 1
sudo ip tuntap add asftap mode tap; sudo ip addr add 192.168.77.1/24 dev asftap; sudo ip link set asftap up
sudo sysctl -qw net.ipv4.ip_forward=1
sudo iptables -I FORWARD -i asftap -j ACCEPT; sudo iptables -I FORWARD -o asftap -j ACCEPT
sudo iptables -t nat -A POSTROUTING -s 192.168.77.0/24 ! -o asftap -j MASQUERADE
sudo sh -c "nohup qemu-system-x86_64 -enable-kvm -cpu host -smp 2 -m 4096 -display none -serial file:$W/serial.log \
  -drive file=disk.img,if=virtio -drive file=seed.img,if=virtio,format=raw -drive file=tree.img,if=virtio,format=raw \
  -netdev tap,id=n,ifname=asftap,script=no,downscript=no -device virtio-net-pci,netdev=n,mac=52:54:00:12:34:56 >qemu.log 2>&1 &"
vm() { ssh -n -i key -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=3 ubuntu@$IP "$@"; }
up() { for _ in $(seq 100); do vm true 2>/dev/null && return 0; sleep 2; done; tail -30 serial.log; return 1; }
up; say $? "the machine is up"
vm 'cloud-init status --wait >/dev/null; sudo apt-get update -q >/dev/null && sudo DEBIAN_FRONTEND=noninteractive apt-get install -yq docker.io nftables >/dev/null 2>&1; docker --version; sudo systemctl enable -q nftables; grep flush /etc/nftables.conf'
vm 'sudo docker run -d --name e2b --restart unless-stopped --network host postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5 nc -lk -p 5008 -e /bin/true >/dev/null; sudo mkdir -p /t'
vm 'echo "LABEL=none" >/dev/null; sudo mount -o ro /dev/vdc /t && ls /t/core/scripts/envoy-firewall.sh'; say $? "the workspace is there"
FW="--uid 5990 --listen-host 10.0.0.1 --seat-port 7470"
fw() { vm "mountpoint -q /t || sudo mount -o ro /dev/vdc /t; sudo env PATH=/t/bin:\$PATH /t/core/scripts/envoy-firewall.sh $*"; }
cat >poll.mjs <<'P'
import net from 'node:net';
import { existsSync, writeFileSync } from 'node:fs';
const [ip, out] = process.argv.slice(2);
const n = { tries: 0, open: 0, refused: 0, silent: 0 };
const one = () => new Promise((done) => {
  const s = net.connect({ host: ip, port: 5008 });
  const end = (k) => { n[k]++; s.destroy(); done(); };
  s.setTimeout(400, () => end('silent'));
  s.once('connect', () => end('open'));
  s.once('error', (e) => end(e.code === 'ECONNREFUSED' ? 'refused' : 'silent'));
});
while (!existsSync(`${out}.stop`)) { n.tries++; void one(); await new Promise((r) => setTimeout(r, 20)); }
await new Promise((r) => setTimeout(r, 600));
writeFileSync(out, JSON.stringify(n));
P
opens() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1])).open))' "$1"; }
# cycle <name>: reboots, waits for ssh and 25 s more, with the poll running all the time.
cycle() {
  local before; before=$(vm cat /proc/sys/kernel/random/boot_id)
  node poll.mjs $IP "$W/$1" & local p=$!
  vm 'sudo systemctl reboot' 2>/dev/null
  local now=''
  for _ in $(seq 100); do now=$(vm cat /proc/sys/kernel/random/boot_id 2>/dev/null); [ -n "$now" ] && [ "$now" != "$before" ] && break; sleep 1; done
  [ -n "$now" ] && [ "$now" != "$before" ]; say $? "$1: ssh answers, and it is another boot"
  vm 'timeout 120 systemctl is-system-running --wait'; sleep 10; touch "$W/$1.stop"; wait $p
  echo "$1: 5008 from the other machine: $(cat "$W/$1")"
}
listening() { vm 'timeout 3 bash -c "exec 3<>/dev/tcp/127.0.0.1/5008"' 2>/dev/null; }

echo "== A. without our tables"
cycle bare; [ "$(opens bare)" -gt 0 ]; say $? "bare: the port is open (the gap)"
echo "== B. installed, then a reboot"
fw install $FW; say $? "install"
cycle kept
listening; say $? "kept: the container runs and listens"
[ "$(opens kept)" = 0 ]; say $? "kept: the port never opened"
fw check $FW; say $? "kept: check, with no install run"
vm 'journalctl -b -o short-monotonic --no-pager -u asf-host-firewall -u nftables -u docker -u systemd-networkd | grep -E "Start|Finish" | cut -c1-120'
vm 'systemctl show asf-host-firewall network-pre.target systemd-networkd docker ssh -p Id -p ActiveState -p ExecMainStartTimestampMonotonic -p ActiveEnterTimestampMonotonic | paste -sd" " | sed "s/  /\n/g"'
[ "$(vm 'systemctl show asf-host-firewall -p ActiveEnterTimestampMonotonic --value')" -lt "$(vm 'systemctl show systemd-networkd -p ExecMainStartTimestampMonotonic --value')" ]; say $? "kept: loaded before the network started"
vm 'sudo journalctl -b --no-pager | grep -iE "ordering cycle|deleted to break" ' ; [ $? = 1 ]; say $? "kept: no ordering cycle"
echo "== C. rules that cannot be loaded, then a reboot"
vm 'echo broken | sudo tee -a /etc/asf-host-firewall.nft >/dev/null'
cycle broken
[ "$(vm systemctl is-active docker)" != active ]; say $? "broken: Docker is $(vm systemctl is-active docker), our unit $(vm systemctl is-active asf-host-firewall)"
! listening; say $? "broken: nothing listens"
[ "$(opens broken)" = 0 ]; say $? "broken: the port never opened"
vm 'ping -c1 -W3 1.1.1.1 >/dev/null || getent hosts github.com >/dev/null'; say $? "broken: the network is up"
echo "== D. repaired as the README says, then remove and a reboot"
fw install $FW >/dev/null; say $? "install"
vm 'sudo systemctl reset-failed docker.service docker.socket && sudo systemctl start docker'; say $? "Docker starts"
sleep 5; listening; say $? "the container is back"
fw remove; say $? "remove"
cycle removed; [ "$(opens removed)" -gt 0 ]; say $? "removed: the port is open again, so the silence of B was the tables"
exit $bad
