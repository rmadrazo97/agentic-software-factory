// Probe only: raw E2B Embed helpers over the product's own HttpE2bClient (header routing on :3002).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { ENVD_PORT, HttpE2bClient } from '../../packages/sandbox-e2b/dist/index.js';

export const API = 'http://127.0.0.1:3000';
export const ENVD = 'http://127.0.0.1:3002';
export const apiKey = readFileSync(process.env.E2B_KEY_FILE, 'utf8').trim();
export const client = new HttpE2bClient({ apiUrl: API, apiKey, envdUrl: () => ENVD });
export const now = () => performance.now();
export { ENVD_PORT };

/** Raw control-plane call: status and parsed body (the caller prints no token). */
export async function api(method, path, body, key = apiKey) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(key ? { 'X-API-Key': key } : {}), 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

/** The adapter's own create body (`buildCreateRequest`), with a lifetime. */
export const body = (templateID, ip, timeout = 3600) => ({
  templateID,
  timeout,
  autoPause: false,
  secure: true,
  allow_internet_access: false,
  network: { allowOut: [ip], denyOut: ['0.0.0.0/0'], allowPublicTraffic: false },
  metadata: { asf: 'probe', asfRunId: 'probe', asfStepId: 'probe' },
});

export async function create(templateID, ip, timeout) {
  let r = await api('POST', '/sandboxes', body(templateID, ip, timeout));
  const t0 = now();
  while (r.status === 503 && now() - t0 < Number(process.env.PROBE_503_WAIT_MS ?? 180_000)) {
    await new Promise((q) => setTimeout(q, 3000));
    r = await api('POST', '/sandboxes', body(templateID, ip, timeout));
  }
  if (now() - t0 > 3000)
    console.log(`(create answered 503 for ${Math.round((now() - t0) / 1000)} s, then ${r.status})`);
  if (r.status !== 201) throw new Error(`create: HTTP ${r.status} ${r.json?.message ?? ''}`);
  return {
    id: r.json.sandboxID,
    conn: { sandboxId: r.json.sandboxID, accessToken: r.json.envdAccessToken, domain: r.json.domain ?? null },
    raw: r.json,
  };
}
export const kill = (id) => client.killSandbox(id);

/** One process in the microVM through envd; output and exit code. */
export async function run(conn, user, cmd, args, ms = 60_000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  let out = '';
  try {
    for await (const e of client.startProcess(conn, { cmd, args, envs: {}, cwd: '/', user }, ac.signal)) {
      if (e.type === 'stdout' || e.type === 'stderr') out += e.data.toString();
      if (e.type === 'end') return { code: e.exited ? e.exitCode : null, out };
    }
    return { code: null, out };
  } finally {
    clearTimeout(t);
  }
}
export const sh = (conn, script, user = 'root', ms) => run(conn, user, '/bin/bash', ['-c', script], ms);

export async function templateByName(name) {
  const { json } = await api('GET', '/templates');
  return json.find((t) => [...(t.aliases ?? []), ...(t.names ?? [])].some((n) => n === name || n.endsWith(`/${name}`)));
}

/** The microVM's address on the host (E2B: 10.11.0.0/16 + slot), found through its Firecracker's netns. Root. */
export function hostAddressOf(sandboxId) {
  const slots = new Map();
  for (const n of readdirSync('/var/run/netns')) {
    const m = /^ns-(\d+)$/.exec(n);
    if (m) slots.set(String(statSync(`/var/run/netns/${n}`).ino), Number(m[1]));
  }
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
    try {
      if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(sandboxId)) continue;
      const slot = slots.get(/\[(\d+)\]/.exec(readlinkSync(`/proc/${pid}/ns/net`))?.[1] ?? '');
      if (slot !== undefined) return `10.11.${slot >> 8}.${slot & 255}`;
    } catch {}
  }
  return null;
}
export const host = (cmd) => execFileSync('bash', ['-c', cmd], { encoding: 'utf8' }).trim();
