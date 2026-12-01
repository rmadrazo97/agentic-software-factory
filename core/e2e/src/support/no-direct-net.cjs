// e2e only (review fix W4): loaded into fake-claude with `--require`. A socket may connect to
// loopback (the run proxy's sandbox listener, the MCP door) and nowhere else, so a regression that
// drops the proxy variables fails the scenario instead of reaching a real model host.
'use strict';
const net = require('node:net');
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  const first = args[0];
  const o = Array.isArray(first) ? first[0] : first;
  const opts =
    typeof o === 'object' && o !== null ? o : { port: o, host: typeof args[1] === 'string' ? args[1] : undefined };
  if (opts.path === undefined) {
    const host = opts.host === undefined ? 'localhost' : String(opts.host);
    if (!LOOPBACK.has(host)) throw new Error(`e2e: a direct connection to ${host} is refused (no proxy)`);
  }
  return connect.apply(this, args);
};
