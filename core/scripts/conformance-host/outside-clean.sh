#!/usr/bin/env bash
# Takes away what the "from outside" cases of the real conformance run set up on this host
# (packages/service/src/testing/outside.ts): two network namespaces with their interfaces, two
# forward rules and a listener. Run as root, and safe to repeat; with nothing there it does nothing.
# The suite runs it before it sets up and at its end, and scripts/conformance.sh at its exit. After a
# `kill -9` of both, run it by hand.
[ "$(id -u)" -eq 0 ] || { echo "outside-clean: run as root: nothing was taken away" >&2; exit 1; }
exec >/dev/null 2>&1
iptables -D FORWARD -i asf-out0 -j ACCEPT
iptables -D FORWARD -o asf-out0 -j ACCEPT
ip netns pids asf-beyond | xargs -r kill
for i in out far; do ip link del "asf-${i}0"; done
for n in outside beyond; do ip netns del "asf-$n"; done
exit 0
