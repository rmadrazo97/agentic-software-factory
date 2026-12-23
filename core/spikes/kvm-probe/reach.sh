#!/bin/bash
# Probe only: who reaches a microVM's ports on this host. reach.sh setup | ask <label> | rule | teardown
# Needs root. GUESTS="name=ip=id ..." for ask.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
img=postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5
ext=$(ip route show default | awk '{print $5; exit}')
ask='for t in "$@"; do ( if nc -z -w 2 "${t%:*}" "${t##*:}" >/dev/null 2>&1; then r=OPEN; else r=closed; fi; echo "${t##*:}=$r" ) & done | sort -n | tr "\n" " "; echo'
http='h=$1; shift; if command -v curl >/dev/null; then curl -s -m 2 -o /dev/null -w "%{http_code}" -H "E2b-Sandbox-Id: $1" -H "E2b-Sandbox-Port: $2" "$h"; else wget -S -T 2 -O /dev/null --header "E2b-Sandbox-Id: $1" --header "E2b-Sandbox-Port: $2" "$h" 2>&1 | awk "/HTTP\\//{c=\$2} END{printf \"%s\", c?c:\"000\"}"; fi'
declare -A who=(
  [1-host-root]="env"
  [2-host-other-user]="setpriv --reuid=65534 --regid=65534 --clear-groups"
  [3-container-hostnet-uid1000]="docker exec probe-host"
  [4-container-bridge]="docker exec probe-bridge"
  [5-machine-as-default-if]="ip netns exec lan2"
)
case $1 in
  setup)
    docker run -d --name probe-host --network host --user 1000:1000 --entrypoint sleep "$img" 3600 >/dev/null
    docker run -d --name probe-bridge --entrypoint sleep "$img" 3600 >/dev/null
    # A machine on a network of this host. E2B accepts forwarding from the default interface; the same rule here.
    ip netns add lan2
    ip link add lanb0 type veth peer name lanb1 netns lan2
    ip link set lanb0 up
    ip addr add 198.18.1.1/24 dev lanb0
    ip -n lan2 link set lanb1 up
    ip -n lan2 addr add 198.18.1.2/24 dev lanb1
    ip -n lan2 route add default via 198.18.1.1
    iptables -A FORWARD -i lanb0 -o e2b-+ -j ACCEPT
    iptables -A FORWARD -i e2b-+ -o lanb0 -j ACCEPT
    echo "default interface $ext; ip_forward $(cat /proc/sys/net/ipv4/ip_forward); docker $(docker version -f '{{.Server.Version}}')"
    iptables -S FORWARD | sed 's/e2b-[0-9]*/e2b-N/g' | sort | uniq -c
    echo "listeners not on loopback:"
    ss -ltnpH | awk '$4 !~ /^(127\.|\[::1\])/ {split($4,a,":"); print a[length(a)], $6}' | sed -E 's/users:\(\("([^"]*)".*/\1/' | sort -un | tr '\n' ';'; echo
    ;;
  ask)
    echo "== $2"
    for w in $(printf '%s\n' "${!who[@]}" | sort); do
      for g in $GUESTS; do
        IFS='=' read -r name ip id <<<"$g"
        printf '%-30s %-9s direct: ' "$w" "$name"
        ${who[$w]} sh -c "$ask" sh "$ip:49983" "$ip:22" "$ip:111" "$ip:8080"
        printf '%-30s %-9s http:   ' "$w" "$name"
        printf 'envd-health=%s envd-files-no-token=%s ' "$(${who[$w]} sh -c "$http" sh "http://$ip:49983/health" x 1)" "$(${who[$w]} sh -c "$http" sh "http://$ip:49983/files?path=/etc/hostname" x 1)"
        for p in 3002 5007; do printf 'via-%s:envd=%s,8080=%s ' $p "$(${who[$w]} sh -c "$http" sh "http://$HOST_IP:$p/health" "$id" 49983)" "$(${who[$w]} sh -c "$http" sh "http://$HOST_IP:$p/" "$id" 8080)"; done
        echo
      done
      printf '%-30s host ports: ' "$w"
      ${who[$w]} sh -c "$ask" sh $(for p in 22 $E2B_PORTS; do echo "$HOST_IP:$p"; done)
    done
    ;;
  rule)
    sed "s/E2B_PORTS/$(echo $E2B_PORTS | tr ' ' ',')/" "$here/guest-in.nft" | nft -f -
    nft list table inet asf_guest_in
    ;;
  teardown)
    docker rm -f probe-host probe-bridge >/dev/null
    ip netns del lan2
    iptables -D FORWARD -i lanb0 -o e2b-+ -j ACCEPT
    iptables -D FORWARD -i e2b-+ -o lanb0 -j ACCEPT
    ;;
esac
