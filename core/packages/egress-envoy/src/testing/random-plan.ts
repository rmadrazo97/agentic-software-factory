// Seeded random plans for the inv-53 property tests (no property-testing dependency: a small PRNG
// is enough, and a failing seed is printed so a case can be replayed).
import { INJECT_METHODS } from '../plan.js';
import type { EgressPlan, InjectRule } from '../proposed-contract.js';

/** mulberry32: deterministic for a seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['registry', 'npm', 'pypi', 'api', 'git', 'cdn', 'mirror', 'files', 'pkg', 'x-1', 'a', 'b9'];
const TLDS = ['org', 'com', 'io', 'dev', 'net', 'example'];
const HEADERS = ['authorization', 'x-api-key', 'private-token', 'x-auth-token'];

function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)] as T;
}

function host(r: () => number): string {
  const labels = 1 + Math.floor(r() * 3);
  return [...Array.from({ length: labels }, () => pick(r, WORDS)), pick(r, TLDS)].join('.');
}

/** A valid EgressPlan (it passes `planProblems`), inject rules included. */
export function randomPlan(r: () => number, runId = 'run-1'): EgressPlan {
  const pool = [...new Set(Array.from({ length: Math.floor(r() * 14) }, () => host(r)))];
  const take = () => pool.splice(Math.floor(r() * pool.length), 1)[0];
  const n = () => Math.floor(r() * 4);
  const grab = (k: number) => Array.from({ length: k }, take).filter((h): h is string => !!h);
  const mirrors = grab(n()).sort();
  const tunnels = grab(n()).sort();
  const injectHosts = grab(n());
  const seat = r() < 0.6 ? { passThrough: grab(n()).sort() } : null;
  const inject: InjectRule[] = [];
  for (const h of injectHosts) {
    const rules = 1 + Math.floor(r() * 2);
    for (let i = 0; i < rules; i++) {
      const methods = [
        ...new Set(Array.from({ length: 1 + Math.floor(r() * 3) }, () => pick(r, INJECT_METHODS))),
      ].sort();
      inject.push({
        host: h,
        methods,
        pathPrefix: pick(r, ['/', '/api/', '/v1/projects/', '/repos/o/r/']),
        header: pick(r, HEADERS),
        secretRef: `s-${inject.length}`,
      });
    }
  }
  return { runId, sandbox: { mirrors, tunnels, open: r() < 0.3, inject }, seat };
}
