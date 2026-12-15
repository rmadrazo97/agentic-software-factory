// plan-ofs WP3 (§6.4): the committed blueprint fragments, the closed `asf:` key list, and the A3
// check `blueprint-differs`. The binding of each key to the engine is the service's table test
// (`core/packages/service/src/blueprint.test.ts`); this file checks the fragments as data.
import { readFileSync } from 'node:fs';
import { type Diagnostic, loadOfsTree, memoryTreeFs, parseYamlResource } from '@asf/ofs';
import { describe, expect, it } from 'vitest';
import { type BlueprintFragment, blueprintUnion, canonicalBlueprint, checkBlueprint } from './blueprint.js';
import { ASF_PREDICATE_KEYS, ASF_PREDICATES } from './predicates.js';

const PACKS = new URL('../../../../packs/', import.meta.url);

function fragment(pack: string): BlueprintFragment {
  const file = `packs/${pack}/ofs/blueprint.yaml`;
  const out: Diagnostic[] = [];
  // Strict reading (A0): duplicate keys, anchors and tags are refused.
  const doc = parseYamlResource(file, readFileSync(new URL(`${pack}/ofs/blueprint.yaml`, PACKS), 'utf8'), 'asf', out);
  expect(out).toEqual([]);
  if (!doc) throw new Error(`${file} did not parse`);
  return { pack, blueprint: doc.value };
}

const core = fragment('core');
const security = fragment('security');
const FRAGMENTS = [core, security];

type Stage = {
  worker: string;
  prompt?: unknown;
  to: string | { stage: string; when: string }[];
  gates?: Record<string, { when?: string }>;
  'x-asf'?: { compose?: string[] };
};
type Blueprint = { worker: string; start: { to: string }; stages: Record<string, Stage> };

function union(): Blueprint {
  const u = blueprintUnion(FRAGMENTS);
  expect(u.diagnostics).toEqual([]);
  return u.blueprint as unknown as Blueprint;
}
const clone = <T>(v: T): T => structuredClone(v);
/** A stage of `b` that must exist. */
function st(b: Blueprint, name: string): Stage {
  const s = b.stages[name];
  if (!s) throw new Error(`no stage ${name}`);
  return s;
}
const edges = (s: Stage) => (typeof s.to === 'string' ? [{ stage: s.to, when: null }] : s.to);
const whens = (b: Blueprint) =>
  Object.values(b.stages).flatMap((s) => [
    ...edges(s).flatMap((e) => (e.when === null ? [] : [e.when])),
    ...Object.values(s.gates ?? {}).flatMap((g) => (g.when === undefined ? [] : [g.when])),
  ]);

describe('plan-ofs §6.4: the asf: keys', () => {
  it('the list is closed: every key is asf:<predicate> with a one-line description', () => {
    expect(ASF_PREDICATE_KEYS.length).toBeGreaterThan(0);
    for (const key of ASF_PREDICATE_KEYS) {
      expect(key).toMatch(/^asf:[a-z][a-z0-9-]*$/);
      const text = ASF_PREDICATES[key];
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toContain('\n');
    }
  });

  it('every when in the committed fragments is a key, and every key is used', () => {
    const used = whens(union());
    for (const w of used) expect(ASF_PREDICATE_KEYS).toContain(w);
    for (const key of ASF_PREDICATE_KEYS) expect(used).toContain(key);
  });
});

describe('plan-ofs §6.4: the committed fragments', () => {
  it('core gives the root and the pipeline; security gives entry stages of its own workers only', () => {
    const c = core.blueprint as Blueprint;
    expect(c.worker).toBe('foreman');
    expect(c.start).toEqual({ to: 'triage' });
    const s = security.blueprint as Partial<Blueprint>;
    expect(Object.keys(s)).toEqual(['stages']);
    for (const [name, stage] of Object.entries(s.stages ?? {})) {
      expect(name).toMatch(/^scan-/);
      expect(['scanner', 'log-triage', 'script-triage']).toContain(stage.worker);
      expect(stage.to).toBe('end');
    }
  });

  it('entry stages have no edge into them; every pipeline stage is reached from start', () => {
    const b = union();
    const into = new Set(Object.values(b.stages).flatMap((s) => edges(s).map((e) => e.stage)));
    into.add(b.start.to);
    const entry = ['event-build', 'session', 'ask', 'onboard', 'context-review', 'scan-scanner'];
    for (const name of entry) expect(into.has(name)).toBe(false);
    for (const name of ['triage', 'spec', 'build', 'verify', 'fix', 'review', 'merge', 'conflict-fix']) {
      expect(into.has(name)).toBe(true);
    }
    // install's order: the pipeline from start first, then the entry stages by name.
    expect(Object.keys(b.stages).slice(0, 4)).toEqual(['triage', 'spec', 'build', 'verify']);
  });

  it('the union with a worker file per stage worker and its stage files is a valid OFS 0.1 tree', () => {
    const b = union();
    const files: Record<string, string> = {
      'factory.yaml': JSON.stringify({
        schemaVersion: '0.1',
        name: 'wp3',
        repositories: [],
        workerDefaults: { model: 'tier/x' },
        blueprint: b,
      }),
    };
    const workers = new Set([b.worker, ...Object.values(b.stages).map((s) => s.worker)]);
    for (const w of workers) {
      files[`workers/${w}/worker.md`] = w === 'foreman' ? '---\nworkerRole: foreman\n---\n' : '---\n---\n';
    }
    for (const s of Object.values(b.stages)) {
      const p = s.prompt as { file?: string };
      if (p.file) files[p.file] = 'Stage text.\n';
    }
    const r = loadOfsTree(memoryTreeFs(files), { strictness: 'ofs', defaultHarnessType: 'claude-code' });
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });
});

describe('plan-ofs §6.4 A3: blueprint-differs', () => {
  const check = (blueprint: unknown, fragments = FRAGMENTS) =>
    checkBlueprint({ blueprint, fragments }).map((d) => ({ code: d.code, path: d.path }));

  it('the union itself passes, with its stage keys in any order', () => {
    const b = union();
    expect(check(b)).toEqual([]);
    const reversed = { ...b, stages: Object.fromEntries(Object.entries(b.stages).reverse()) };
    expect(check(reversed)).toEqual([]);
  });

  it('inert text (displayName, description, inputs, outputs; gate prompt and outputs) is ignored', () => {
    const b = clone(union());
    const triage = st(b, 'triage') as Stage & Record<string, unknown>;
    triage.displayName = 'Other';
    triage.description = 'Other';
    triage.outputs = 'Other';
    triage.inputs = 'Other';
    (triage.gates as Record<string, Record<string, unknown>>).accept = {
      when: 'asf:no-standing-accept-rule',
      prompt: 'Other',
      outputs: 'Other',
    };
    expect(check(b)).toEqual([]);
  });

  it('a reordered edge list differs (first match wins)', () => {
    const b = clone(union());
    (st(b, 'verify').to as unknown[]).reverse();
    expect(check(b)).toEqual([{ code: 'blueprint-differs', path: 'blueprint.stages.verify' }]);
  });

  it('a removed edge, a changed when, a changed compose or a changed worker differs', () => {
    const removed = clone(union());
    (st(removed, 'merge').to as unknown[]).pop();
    expect(check(removed)).toEqual([{ code: 'blueprint-differs', path: 'blueprint.stages.merge' }]);
    const when = clone(union());
    (st(when, 'triage').gates as { accept: { when: string } }).accept.when = 'asf:declined';
    expect(check(when)).toEqual([{ code: 'blueprint-differs', path: 'blueprint.stages.triage' }]);
    const compose = clone(union());
    st(compose, 'spec')['x-asf'] = { compose: ['body', 'prompt', 'skill:core-kit-interview', 'skill:core-kit-spec'] };
    expect(check(compose)).toEqual([{ code: 'blueprint-differs', path: 'blueprint.stages.spec' }]);
    const worker = clone(union());
    st(worker, 'build').worker = 'sre';
    expect(check(worker)).toEqual([{ code: 'blueprint-differs', path: 'blueprint.stages.build' }]);
  });

  it('a missing stage, an extra stage and a changed root differ', () => {
    const b = clone(union());
    delete (b.stages as Record<string, unknown>)['scan-scanner'];
    (b.stages as Record<string, unknown>).local = { worker: 'implement', prompt: 'x', to: 'end' };
    b.start = { to: 'build' };
    expect(check(b)).toEqual([
      { code: 'blueprint-differs', path: 'blueprint.start' },
      { code: 'blueprint-differs', path: 'blueprint.stages.local' },
      { code: 'blueprint-differs', path: 'blueprint.stages.scan-scanner' },
    ]);
  });

  it('a tree pinned without security must not carry its stages', () => {
    expect(check(union(), [core])).toEqual([
      { code: 'blueprint-differs', path: 'blueprint.stages.scan-log-triage' },
      { code: 'blueprint-differs', path: 'blueprint.stages.scan-scanner' },
      { code: 'blueprint-differs', path: 'blueprint.stages.scan-script-triage' },
    ]);
  });

  it('gate order counts', () => {
    const b = clone(union());
    st(b, 'merge').gates = { second: { when: 'asf:declined' }, ...st(b, 'merge').gates };
    const fragments = [
      { pack: 'core', blueprint: { ...clone(core.blueprint as Blueprint) } },
      security,
    ] as BlueprintFragment[];
    const merge = st(fragments[0]?.blueprint as Blueprint, 'merge');
    merge.gates = { ...merge.gates, second: { when: 'asf:declined' } };
    expect(check(b, fragments)).toEqual([{ code: 'blueprint-differs', path: 'blueprint.stages.merge' }]);
  });

  it('two packs giving one stage, or no pack giving the root, has no union', () => {
    expect(check(union(), [core, core]).length).toBeGreaterThan(0);
    expect(check(union(), [security])).toEqual([{ code: 'blueprint-differs', path: 'blueprint' }]);
    expect(check('not a blueprint')).toEqual([{ code: 'blueprint-differs', path: 'blueprint' }]);
  });

  it('the comparable form keeps edge order and gate order and drops inert text', () => {
    const c = canonicalBlueprint({
      worker: 'foreman',
      stages: {
        b: { worker: 'w', displayName: 'B', gates: { z: { when: 'k', prompt: 'p' }, a: { when: 'j' } }, to: 'end' },
        a: { to: [{ when: 'x', stage: 'end' }] },
      },
    });
    expect(JSON.stringify(c)).toBe(
      JSON.stringify({
        stages: {
          a: { to: [{ stage: 'end', when: 'x' }] },
          b: {
            gates: [
              ['z', { when: 'k' }],
              ['a', { when: 'j' }],
            ],
            to: 'end',
            worker: 'w',
          },
        },
        worker: 'foreman',
      }),
    );
  });
});
