// A test double of `@asf/spec`'s `explain`, written from its contract in `@asf/api`
// (`SpecApi.explain`), so the CLI's `explain` tests do not depend on V4-3's build. `explain.test.ts`
// also runs against the real `spec` once it is built. Test code only.
//
// Rows: every leaf under `spec:` of `.factory/factory.yaml` (`lanes.development.maxOpenPRs`) with
// its file and line; `policy.ceilings.<k>` from each local policy; a row whose last key names a
// ceiling is bounded by it; one built-in row (`review.maxFixSteps`).
import type { ExplainRow, SpecProblem } from '@asf/api';
import { isMap, isScalar, isSeq, LineCounter, type Node, parseDocument } from 'yaml';
import type { SpecExplain } from '../deps.js';

export const FACTORY_YAML = '.factory/factory.yaml';
export const BUILT_IN_ROW: ExplainRow = { path: 'review.maxFixSteps', value: 3, origin: 'built-in' };

function refused(file: string, message: string): { ok: false; problems: SpecProblem[] } {
  return { ok: false, problems: [{ layer: 'parse', rule: 'parse.yaml', file, line: null, message, fix: 'fix it' }] };
}

type Leaf = { path: string; value: ExplainRow['value']; line: number };

function leaves(node: unknown, path: string, lc: LineCounter, out: Leaf[]): void {
  const lineOf = (n: unknown) => {
    const r = (n as Node | null)?.range;
    return r ? lc.linePos(r[0]).line : 1;
  };
  if (isMap(node)) {
    for (const p of node.items) {
      const k = isScalar(p.key) ? String(p.key.value) : '?';
      leaves(p.value, path ? `${path}.${k}` : k, lc, out);
    }
  } else if (isSeq(node) && node.items.every(isScalar)) {
    out.push({ path, value: node.items.map((i) => (isScalar(i) ? String(i.value) : '')), line: lineOf(node) });
  } else if (isSeq(node)) {
    node.items.forEach((i, n) => {
      leaves(i, `${path}[${n}]`, lc, out);
    });
  } else if (isScalar(node)) {
    const v = node.value;
    const value = typeof v === 'number' || typeof v === 'boolean' || v === null ? v : String(v);
    out.push({ path, value, line: lineOf(node) });
  }
}

function specLeaves(file: string, bytes: Buffer): Leaf[] | string {
  const lc = new LineCounter();
  const doc = parseDocument(bytes.toString('utf8'), { lineCounter: lc });
  if (doc.errors.length > 0) return `${file} is not valid YAML`;
  const spec = isMap(doc.contents) ? doc.contents.get('spec', true) : undefined;
  if (!isMap(spec)) return `${file} has no spec`;
  const out: Leaf[] = [];
  leaves(spec, '', lc, out);
  return out;
}

export interface FakeExplainCall {
  files: string[];
  target: string | undefined;
}

export function fakeSpecExplain(calls: FakeExplainCall[] = []): SpecExplain {
  return (files, target, _opts) => {
    calls.push({ files: [...files.keys()], target });
    const factory = files.get(FACTORY_YAML);
    if (!factory) return refused(FACTORY_YAML, 'factory.yaml is required');
    const main = specLeaves(FACTORY_YAML, factory);
    if (typeof main === 'string') return refused(FACTORY_YAML, main);

    const ceilings = new Map<string, ExplainRow>();
    for (const [file, bytes] of files) {
      if (!bytes || !file.startsWith('.factory/policies/')) continue;
      const ls = specLeaves(file, bytes);
      if (typeof ls === 'string') return refused(file, ls);
      for (const l of ls) {
        if (!l.path.startsWith('ceilings.')) continue;
        const path = `policy.${l.path}`;
        ceilings.set(l.path.slice('ceilings.'.length), { path, value: l.value, origin: { file, line: l.line } });
      }
    }

    const rows: ExplainRow[] = main.map((l) => {
      const row: ExplainRow = { path: l.path, value: l.value, origin: { file: FACTORY_YAML, line: l.line } };
      const c = ceilings.get(l.path.split('.').at(-1) ?? '');
      return c ? { ...row, bound: { by: c.path, value: c.value } } : row;
    });
    rows.push(...ceilings.values(), BUILT_IN_ROW);
    const keep = (p: string) => !target || p === target || p.startsWith(`${target}.`) || p.startsWith(`${target}/`);
    return { ok: true, rows: rows.filter((r) => keep(r.path)) };
  };
}
