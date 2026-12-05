// AU-20: `visual:explain` on the service side. The offer (off unless pinned AND attached; a pack
// that lacks the skill refuses the start), the record (refs only to the pull request's files, the
// code read from the forge at the head and masked, never taken from the agent), the API's view,
// and the one trusted viewer page (its shipped copies equal, its CSP hashes match its own script
// and style, the data block escaped, the standalone renderer giving the same page).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type AddOnPackContents,
  ApiError,
  type DraftBrief,
  type EffectiveConfig,
  EXPLAIN_LIMITS,
  type ExplainDoc,
  type ExplainView,
  mask,
  type Repo,
  type StoredVisual,
  stepOutputJsonSchema,
  type VisualStore,
} from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StartRefused } from '../context.js';
import { visualKitFor } from '../packs/visual.js';
import { effectiveConfig as reviewConfig } from '../review/testing/context.js';
import {
  checkExplain,
  EXPLAIN_VIEWER_FILE,
  EXPLAIN_WHERE,
  explainCode,
  explainKitFor,
  explainPageHeaders,
  explainViewer,
  explainViewerOf,
  itemExplain,
  recordExplain,
  renderExplainPage,
} from './explain.js';

const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const quietLog = () => {
  const lines: string[] = [];
  const log = (lvl: string) => (event: string, data?: unknown) => lines.push(`${lvl} ${event} ${JSON.stringify(data)}`);
  return { lines, log: { info: log('info'), warn: log('warn'), error: log('error') } };
};

// ---- the offer ----

const PACK: AddOnPackContents = {
  alias: 'visual',
  version: '0.1.0',
  agents: {},
  skills: {
    flow: { name: 'visual:flow', body: '# Flow\n' },
    mock: { name: 'visual:mock', body: '# Mock\n' },
    status: { name: 'visual:status', body: '# Status\n' },
    explain: { name: 'visual:explain', body: '# Explain\n' },
  },
  source: null,
};
const LOCK = {
  alias: 'visual' as const,
  git: 'https://github.com/asf-packs/visual',
  ref: 'v0.1.0',
  commit: 'a'.repeat(40),
  contentHash: `sha256:${'b'.repeat(64)}`,
};
const base = reviewConfig({ owner: 'o', name: 'r' }, 'c'.repeat(40));
const APP = Object.keys(base.apps)[0] as string;
const config = (o: { pinned?: boolean; refs?: string[] }): EffectiveConfig => ({
  ...base,
  apps: {
    ...base.apps,
    [APP]: {
      ...(base.apps[APP] as EffectiveConfig['apps'][string]),
      ...(o.refs
        ? {
            skills: o.refs.map((ref) => ({
              ref,
              source: 'pack' as const,
              alias: ref.split(':')[0] as string,
              name: ref.split(':')[1] as string,
            })),
          }
        : {}),
    },
  },
  ...(o.pinned ? { addOnPacks: { visual: LOCK } } : {}),
});
const source = (calls: { n: number }, pack: AddOnPackContents = PACK) => ({
  loadVisual: async () => {
    calls.n += 1;
    return pack;
  },
});

describe('explainKitFor: the offer', () => {
  it('off (X-1): not pinned, or pinned but not attached: null, and the pack is never read', async () => {
    const calls = { n: 0 };
    const schema = stepOutputJsonSchema('triage');
    for (const c of [
      config({}),
      config({ refs: ['visual:explain'] }),
      config({ pinned: true }),
      config({ pinned: true, refs: ['visual:flow'] }),
    ]) {
      expect(await explainKitFor({ packSource: source(calls) }, c, APP, 'triage', 'kit\n', schema)).toBeNull();
    }
    expect(
      await explainKitFor(
        { packSource: source(calls) },
        config({ pinned: true, refs: ['visual:explain'] }),
        null,
        'triage',
        'k',
        schema,
      ),
    ).toBeNull();
    expect(calls.n).toBe(0);
  });

  it('on: the skill and one fixed line follow the kit; the schema gains an optional `explain`', async () => {
    const c = config({ pinned: true, refs: ['visual:explain'] });
    for (const kind of ['triage', 'spec', 'verify'] as const) {
      const base = stepOutputJsonSchema(kind);
      const r = await explainKitFor({ packSource: source({ n: 0 }) }, c, APP, kind, 'core kit\n', base);
      expect(r?.kitText.startsWith(`core kit\n\n# Explain\n\n${EXPLAIN_WHERE}`)).toBe(true);
      expect(r?.kitText.includes('pull request’s changed files')).toBe(kind === 'verify');
      expect(Object.keys(r?.outputSchema.properties as object).sort()).toEqual(
        [...Object.keys(base.properties as object), 'explain'].sort(),
      );
      expect(r?.outputSchema.required).toEqual(base.required);
    }
  });

  it('never rides AU-19’s `visuals` list: an app with only `visual:explain` gets no visuals offer', async () => {
    const c = config({ pinned: true, refs: ['visual:explain'] });
    expect(await visualKitFor({ packSource: source({ n: 0 }) }, c, APP, 'triage', 'k')).toBeNull();
  });

  it('a pinned pack without the skill refuses the start (visual-pack), fail closed', async () => {
    const c = config({ pinned: true, refs: ['visual:explain'] });
    const { explain: _, ...skills } = PACK.skills;
    const r = explainKitFor({ packSource: source({ n: 0 }, { ...PACK, skills }) }, c, APP, 'spec', 'k', {});
    await expect(r).rejects.toThrow(StartRefused);
    await expect(explainKitFor({}, c, APP, 'spec', 'k', {})).rejects.toMatchObject({ rules: ['visual-pack'] });
  });
});

// ---- the record ----

const DOC = (refs?: ExplainDoc['root']['refs']): ExplainDoc => ({
  version: 1,
  title: 'Pay now',
  summary: 'Pays an invoice.',
  root: {
    id: 'pay',
    label: 'Pay now',
    kind: 'block',
    explain: 'Takes the payment.',
    children: [
      { id: 'check', label: 'Checks the card', kind: 'step', explain: 'Asks the provider.', ...(refs ? { refs } : {}) },
      { id: 'receipt', label: 'Shows the receipt', kind: 'io', explain: 'Shows it.' },
    ],
    flow: [{ from: 'check', to: 'receipt' }],
  },
});

describe('checkExplain and explainCode (pure)', () => {
  it('refs before a pull request, or to a file it does not change, are refused', () => {
    const d = DOC([{ file: 'src/pay.ts', start: 1, end: 2 }]);
    expect(checkExplain(d, null, mask)).toEqual({ problem: { rule: 'ref-without-pr', at: 'root.children.0.refs.0' } });
    expect(checkExplain(d, ['src/other.ts'], mask)).toMatchObject({ problem: { rule: 'ref-not-in-pr' } });
    expect(checkExplain(d, ['src/pay.ts'], mask)).toHaveProperty('doc');
  });

  it('agent text is masked, then checked again', () => {
    const d = DOC();
    d.root.explain = `Uses ${SECRET} to pay.`;
    const r = checkExplain(d, null, mask);
    expect('doc' in r && JSON.stringify(r.doc)).not.toContain(SECRET);
  });

  it('a `code` field from the agent is refused: code never comes from the agent', () => {
    const d = DOC() as unknown as Record<string, unknown>;
    expect(checkExplain({ ...d, code: [{ file: 'src/pay.ts', text: 'evil' }] }, ['src/pay.ts'], mask)).toMatchObject({
      problem: { rule: 'unknown-field' },
    });
  });

  it('reads each range with context, masks it, shows unsafe characters, and stops at the byte cap', async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    lines[9] = `const key = '${SECRET}';`;
    lines[10] = 'const s = "a\u202eb";';
    const big = Array.from(
      { length: 1200 },
      (_, i) => `const value${i} = compute(${i}) + other(${i}) + more(${i});`,
    ).join('\n');
    expect(Buffer.byteLength(big)).toBeGreaterThan(EXPLAIN_LIMITS.codeBytes);
    const files: Record<string, string> = { 'a.ts': lines.join('\n'), 'big.ts': big };
    const read = async (f: string) => (f in files ? Buffer.from(files[f] as string) : null);
    const code = await explainCode(
      [
        { file: 'a.ts', start: 9, end: 11 },
        { file: 'gone.ts', start: 1, end: 2 },
        { file: 'a.ts', start: 19, end: 40 },
        { file: 'a.ts', start: 30, end: 31 },
        { file: 'big.ts', start: 1, end: 199 },
        { file: 'big.ts', start: 200, end: 399 },
        { file: 'big.ts', start: 400, end: 599 },
        { file: 'big.ts', start: 600, end: 799 },
        { file: 'big.ts', start: 800, end: 999 },
        { file: 'big.ts', start: 1000, end: 1199 },
      ],
      read,
      mask,
    );
    expect(code[0]).toMatchObject({ file: 'a.ts', start: 9, end: 11, firstLine: 6 });
    expect(code[0]?.text?.split('\n')).toHaveLength(9);
    expect(code[0]?.text).not.toContain(SECRET);
    expect(code[0]?.text).toContain('\\u{202e}');
    expect(code[1]).toMatchObject({ file: 'gone.ts', text: null });
    expect(code[2]?.text?.split('\n')).toEqual(['line 16', 'line 17', 'line 18', 'line 19', 'line 20']);
    expect(code[3]?.text).toBeNull(); // past the end of the file
    expect(code[4]?.text).toBeTypeOf('string');
    expect(code.at(-1)?.text).toBeNull(); // over the cap
    expect(code.reduce((a, c) => a + Buffer.byteLength(c.text ?? ''), 0)).toBeLessThanOrEqual(EXPLAIN_LIMITS.codeBytes);
  });
});

/** An in-memory `VisualStore`, as the Postgres one behaves for one item. */
function memoryVisuals(): VisualStore & { rows: StoredVisual[] } {
  const rows: StoredVisual[] = [];
  return {
    rows,
    async put({ stepKind, visual }) {
      const i = rows.findIndex((r) => r.name === visual.name);
      if (i >= 0) rows.splice(i, 1);
      rows.push({
        name: visual.name,
        kind: visual.kind,
        stepKind,
        bytes: Buffer.byteLength(visual.body),
        createdAt: '2026-12-05T00:00:00.000Z',
        body: visual.body,
      });
    },
    async list() {
      return rows;
    },
  };
}

describe('recordExplain: the code comes from the forge at the head, never from the agent', () => {
  let forge: FakeForge;
  let repo: Repo;
  const HEAD_V1 = [
    'export function pay() {',
    '  // v1 at the head',
    `  const key = '${SECRET}';`,
    '  return key;',
    '}',
  ];
  beforeAll(async () => {
    forge = new FakeForge();
    repo = fakeRepo();
    await forge.addRepo(repo, { 'src/pay.ts': 'export function pay() {}\n', 'README.md': '# app\n' });
  }, 60_000);
  afterAll(async () => {
    await forge?.cleanup();
  });

  it('stores the doc, masked, and the ranges read at the given head (a later push is not read)', async () => {
    const head = await forge.pushAs(repo, 'factory/ASF-1', {
      authorId: 1,
      files: { 'src/pay.ts': `${HEAD_V1.join('\n')}\n`, 'src/receipt.ts': 'export const r = 1;\n' },
    });
    await forge.pushAs(repo, 'factory/ASF-1', { authorId: 1, files: { 'src/pay.ts': 'changed after the head\n' } });
    const visuals = memoryVisuals();
    const { lines, log } = quietLog();
    const ctx = { visuals, mask, clock: { now: () => new Date('2026-12-05T00:00:00Z') }, log, forge } as never;
    const stored = await recordExplain(ctx, {
      item: { id: '00000000-0000-4000-8000-000000000001', key: 'ASF-1' },
      stepId: null,
      stepKind: 'verify',
      raw: DOC([{ file: 'src/pay.ts', start: 2, end: 3 }]),
      pr: { repo, headSha: head, files: ['src/pay.ts', 'src/receipt.ts'] },
    });
    expect(stored).toBe(true);
    const row = visuals.rows[0];
    expect([row?.name, row?.kind, row?.stepKind]).toEqual(['explain', 'explain', 'verify']);
    const rec = JSON.parse(row?.body ?? '{}');
    expect(rec.head).toBe(head);
    expect(rec.code).toHaveLength(1);
    expect(rec.code[0].firstLine).toBe(1);
    expect(rec.code[0].text).toContain('// v1 at the head');
    expect(rec.code[0].text).not.toContain('changed after the head');
    expect(rec.code[0].text).not.toContain(SECRET);
    expect(lines.join('\n')).toContain('explain.stored');
  });

  it('a ref outside the pull request’s files drops the explainer, logged with its rule; nothing is read', async () => {
    const visuals = memoryVisuals();
    const { lines, log } = quietLog();
    const reads = { n: 0 };
    const spy = {
      mirror: async () => {
        reads.n++;
        return forge.mirror(repo);
      },
    };
    const ctx = { visuals, mask, clock: { now: () => new Date() }, log, forge: spy } as never;
    const stored = await recordExplain(ctx, {
      item: { id: '00000000-0000-4000-8000-000000000002', key: 'ASF-2' },
      stepId: null,
      stepKind: 'verify',
      raw: DOC([{ file: 'README.md', start: 1, end: 1 }]),
      pr: { repo, headSha: 'f'.repeat(40), files: ['src/pay.ts'] },
    });
    expect(stored).toBe(false);
    expect(visuals.rows).toEqual([]);
    expect(reads.n).toBe(0);
    expect(lines.join('\n')).toContain('"rule":"ref-not-in-pr"');
  });

  it('never throws: a store failure is logged', async () => {
    const { lines, log } = quietLog();
    const visuals = {
      put: async () => {
        throw new Error('db down');
      },
      list: async () => [],
    };
    const ctx = { visuals, mask, clock: { now: () => new Date() }, log, forge } as never;
    const r = await recordExplain(ctx, {
      item: { id: 'x', key: 'ASF-3' },
      stepId: null,
      stepKind: 'triage',
      raw: DOC(),
      pr: null,
    });
    expect(r).toBe(false);
    expect(lines.join('\n')).toContain('explain.store_failed');
  });
});

// ---- the view ----

const record = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 1, stepKind: 'triage', head: null, doc: DOC(), code: [], ...over });
function viewCtx(body: string, pinned = true) {
  const { log } = quietLog();
  const item = {
    id: '00000000-0000-4000-8000-000000000009',
    key: 'ASF-9',
    origin: 'person',
    requesterId: 'p',
    raise: null,
  };
  return {
    factory: { current: () => (pinned ? config({ pinned: true }) : config({})) },
    store: { getWorkItemByKey: async (k: string) => (k === item.key ? item : null) },
    visuals: {
      put: async () => {},
      list: async () => [
        {
          name: 'explain',
          kind: 'explain',
          stepKind: 'triage',
          bytes: body.length,
          createdAt: '2026-12-05T00:00:00.000Z',
          body,
        },
      ],
    },
    log,
  } as never;
}

describe('itemExplain', () => {
  it('the stored record as the API view', async () => {
    const v = await itemExplain(viewCtx(record()), 'ASF-9', 'cli');
    expect(v).toEqual({
      key: 'ASF-9',
      stepKind: 'triage',
      head: null,
      createdAt: '2026-12-05T00:00:00.000Z',
      doc: DOC(),
      code: [],
    });
  });

  it('not found while unpinned (a default install), for an unknown key, or a record that fails its checks', async () => {
    await expect(itemExplain(viewCtx(record(), false), 'ASF-9', 'cli')).rejects.toBeInstanceOf(ApiError);
    await expect(itemExplain(viewCtx(record()), 'ASF-10', 'cli')).rejects.toMatchObject({ code: 'not-found' });
    const bad = DOC();
    bad.root.label = '<b>x</b>';
    await expect(itemExplain(viewCtx(record({ doc: bad })), 'ASF-9', 'cli')).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(itemExplain(viewCtx('not json'), 'ASF-9', 'cli')).rejects.toMatchObject({ code: 'not-found' });
  });
});

// ---- the viewer ----

const NASTY = '</script><img src=x onerror=alert(1)>';
const nastyView = (): ExplainView => {
  const doc = DOC([{ file: 'src/pay.ts', start: 1, end: 1 }]);
  const first = (doc.root.children ?? [])[0];
  if (first) first.label = NASTY;
  doc.title = "$' $& $` </script>";
  return {
    key: 'ASF-9',
    stepKind: 'verify',
    head: 'a'.repeat(40),
    createdAt: '2026-12-05T00:00:00.000Z',
    doc,
    code: [{ file: 'src/pay.ts', start: 1, end: 1, firstLine: 1, text: '</script><script>alert(2)</script>' }],
  };
};

describe('the trusted viewer', () => {
  it('the service serves the same file the pack ships (one design)', () => {
    expect(readFileSync(EXPLAIN_VIEWER_FILE, 'utf8')).toBe(
      readFileSync(`${REPO_ROOT}packs/visual/viewer/explain.html`, 'utf8'),
    );
  });

  it('is self-contained: one inline script and style, no external URL, data only via textContent', () => {
    const t = readFileSync(EXPLAIN_VIEWER_FILE, 'utf8');
    expect(() => explainViewerOf(t)).not.toThrow();
    expect(t).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    expect(t).not.toMatch(/\b(?:src|href)\s*=/);
    expect(() => explainViewerOf(t.replace('</style>', '</style><link href="https://x.test/a.css">'))).toThrow();
    expect(() => explainViewerOf(`${t}<script>1</script>`)).toThrow();
  });

  it('the CSP pins the shipped script and style by hash, and nothing else', () => {
    const t = readFileSync(EXPLAIN_VIEWER_FILE, 'utf8');
    const script = /<script>([\s\S]*?)<\/script>/.exec(t)?.[1] ?? '';
    const style = /<style>([\s\S]*?)<\/style>/.exec(t)?.[1] ?? '';
    const h = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
    const v = explainViewer();
    expect(v.scriptHash).toBe(h(script));
    expect(v.styleHash).toBe(h(style));
    expect(v.metaCsp).toBe(
      `default-src 'none'; script-src ${h(script)}; style-src ${h(style)}; img-src data:; base-uri 'none'; form-action 'none'`,
    );
    const headers = explainPageHeaders();
    expect(headers['content-security-policy']).toBe(`${v.metaCsp}; frame-ancestors 'none'; sandbox allow-scripts`);
    expect(headers['x-content-type-options']).toBe('nosniff');
    // The page carries the same policy, so a file opened from disk keeps it.
    expect(renderExplainPage(nastyView())).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${v.metaCsp}">`,
    );
  });

  it('embeds the data as JSON that cannot end its block: a hostile label stays text (DOM-less check)', () => {
    const html = renderExplainPage(nastyView());
    const block = /<script type="application\/json" id="explain-data">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    expect(block).not.toMatch(/[<>&]/);
    expect(JSON.parse(block)).toEqual(nastyView());
    // Exactly the template's two script elements: the data block and the viewer's own script.
    expect(html.match(/<script/g)).toHaveLength(2);
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).not.toContain('<img');
    // `$'`, `$&` and `` $` `` in the data are text, not replacement patterns.
    expect(html.split('id="explain-data"')).toHaveLength(2);
  });

  it('the standalone renderer gives the same page as the service for the same view', () => {
    const example = `${REPO_ROOT}packs/visual/examples/autonomy.explain.json`;
    const r = spawnSync(
      process.execPath,
      [`${REPO_ROOT}packs/visual/viewer/render.mjs`, example, '--code-root', REPO_ROOT, '--key', 'autonomy'],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
    );
    expect(r.status, r.stderr).toBe(0);
    const block = /<script type="application\/json" id="explain-data">([\s\S]*?)<\/script>/.exec(r.stdout)?.[1] ?? '';
    const view = JSON.parse(block) as ExplainView;
    expect(view.doc).toEqual(JSON.parse(readFileSync(example, 'utf8')));
    expect(view.code.length).toBeGreaterThan(10);
    expect(view.code.every((c) => typeof c.text === 'string' && c.text.length > 0)).toBe(true);
    expect(r.stdout).toBe(renderExplainPage(view));
  });
});

// ---- on the real store: triage offered `explain` (and X-1 when not offered) ----

import { intakeModule } from '../intake/index.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from '../intake/testing/harness.js';
import { triageNext } from '../intake/triage.js';

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Pay now on invoices',
  intent: 'An unpaid invoice shows a Pay now button.',
  acceptance: ['An unpaid invoice shows Pay now'],
  questions: [],
};

describe.skipIf(!hasDatabase)('triage with an explainer, on the store', () => {
  let db: TestDb;
  let forge: FakeForge;
  let t: TestCtx;
  let http: RecordingHttp;
  let cfg: EffectiveConfig;

  beforeAll(async () => {
    db = await freshDatabase('explain');
    forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': '# app\n' });
    cfg = effectiveConfig({ 'my-app': repo });
    t = makeCtx({ store: db.store, forge, config: cfg, controlRepo: repo });
    (t.ctx as { visuals?: VisualStore }).visuals = (db.store as unknown as { visuals: VisualStore }).visuals;
    http = new RecordingHttp();
    intakeModule.register(t.ctx, http);
  }, 60_000);
  afterAll(async () => {
    await db?.drop();
    await forge?.cleanup();
  });

  const request = async () =>
    (await http.call('request', { app: 'my-app', text: 'Add Pay now to invoices' }, caller('cli'))) as {
      key: string;
    };

  it('offered: the brief is drafted and the planned design is stored, masked, served as a view', async () => {
    const { key } = await request();
    const other = await db.store.getWorkItemByKey((await request()).key);
    const step = await db.store.startStep({
      runId: null,
      workItemId: other?.id ?? '',
      kind: 'triage',
      mcpTokenHash: null,
      actor: 'service',
    });
    await db.store.moveItem(other?.id ?? '', { from: 'created', to: 'cancelled', reason: 'killed', actor: 'service' });
    const d = DOC();
    d.root.detail = `Signs with ${SECRET}.`;
    t.steps.push({
      stepId: step.id,
      explainOffered: true,
      result: { ok: true, turns: 1, permissionDenials: 0, structured: { ...BRIEF, explain: d } },
    });
    expect(await triageNext(t.ctx)).toBe(key);
    const item = await db.store.getWorkItemByKey(key);
    expect(item?.state).toBe('triaged');
    expect((await db.store.getLatestBrief(item?.id ?? ''))?.body).toEqual(BRIEF);
    t.state.config = { ...cfg, addOnPacks: { visual: LOCK } };
    const view = await itemExplain(t.ctx, key, 'cli');
    expect([view.stepKind, view.head, view.code]).toEqual(['triage', null, []]);
    expect(view.doc.root.detail).not.toContain(SECRET);
    expect(renderExplainPage(view)).toContain('id="explain-data"');
    t.state.config = cfg;
  });

  it('not offered: an `explain` field fails the item as any extra field does today (X-1)', async () => {
    const { key } = await request();
    t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: { ...BRIEF, explain: DOC() } } });
    expect(await triageNext(t.ctx)).toBe(key);
    const item = await db.store.getWorkItemByKey(key);
    expect([item?.state, item?.reason]).toEqual(['failed', 'harness']);
  });

  it('offered, a bad explainer never fails the brief; a verify step stores an explainer only', async () => {
    const { key } = await request();
    const bad = DOC();
    bad.root.explain = 'See [docs](x)';
    t.steps.push({
      explainOffered: true,
      result: { ok: true, turns: 1, permissionDenials: 0, structured: { ...BRIEF, explain: bad } },
    });
    expect(await triageNext(t.ctx)).toBe(key);
    const item = await db.store.getWorkItemByKey(key);
    expect(item?.state).toBe('triaged');
    expect(t.log.lines.join('\n')).toContain('"rule":"markdown-link"');
    const store = (db.store as unknown as { visuals: VisualStore }).visuals;
    await expect(
      store.put({
        workItemId: item?.id ?? '',
        stepId: null,
        stepKind: 'verify',
        visual: { kind: 'mermaid', name: 'flow', body: 'flowchart LR\n  A --> B' },
        expiresAt: new Date(Date.now() + 86_400_000),
      }),
    ).rejects.toThrow();
  });
});
