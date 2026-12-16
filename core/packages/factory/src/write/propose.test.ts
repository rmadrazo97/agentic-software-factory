// plan-ofs WP7c (§7.6, §10 S1, S22, S24): the settings writer. Each typed edit changes only its
// declared files and YAML paths (comments, order and bodies kept), the whole resulting tree is
// validated before anything is proposed, and `checkDeclared` refuses any change outside the
// declared scope however the edit was applied.
import type { OnboardReport } from '@asf/api';
import { LEVEL_TRIGGERS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { appOf, baseSpec, COMMIT, CONTROL, specFiles, type TreeSpec } from '../testing/tree.js';
import { type Declared, TYPED_EDIT_KINDS, type TypedEdit } from './edits.js';
import { changedLines as diffLines } from './lines.js';
import { checkDeclared, declaredOf, type ProposeResult, proposeEdit } from './propose.js';

const enc = (t: string) => new TextEncoder().encode(t);
const dec = (b: Uint8Array | undefined) => (b === undefined ? undefined : new TextDecoder().decode(b));

/** The base tree with `factory.yaml` as hand-written block YAML, with comments. */
function treeOf(spec: TreeSpec = baseSpec(), extra: Record<string, string> = {}): Map<string, Uint8Array> {
  const files = specFiles(spec);
  files['factory.yaml'] = `# The owner's factory (hand-written).\n${stringify(spec.factory, { lineWidth: 0 })}`.replace(
    'x-asf:\n  profile: 1',
    'x-asf:\n  profile: 1 # ASF profile 1',
  );
  return new Map(Object.entries({ ...files, ...extra }).map(([k, v]) => [k, enc(v)]));
}

const scanAutomation = (enabled?: boolean) =>
  [
    '---',
    '# nightly dependency scan',
    ...(enabled === undefined ? [] : [`enabled: ${enabled}`]),
    'triggers:',
    '  - provider: schedule',
    '    event: cron_fired',
    '    schedule: {name: nightly-deps, cron: "0 3 * * *"}',
    'stage: scan-scanner',
    'x-asf: {lane: scan, maxOpenPRs: 1}',
    '---',
    'The body stays exactly as written.\n',
  ].join('\n');

const propose = (edits: TypedEdit[], files = treeOf()): ProposeResult =>
  proposeEdit({ files, commit: COMMIT, controlRepo: CONTROL }, edits);

const rules = (r: ProposeResult) => (r.ok ? [] : r.diagnostics.map((d) => d.rule));
const ok = (r: ProposeResult) => {
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r.diagnostics)}`);
  return r;
};
/** The lines of `after` a line diff against `before` marks changed (`lines.ts`). */
const changedLines = (before: string | null, after: string) => {
  const lines = after.split('\n');
  return diffLines(before ?? '', after).map((n) => lines[n - 1]);
};

describe('proposeEdit (§7.6)', () => {
  it('setOperation: one key, comments and order kept, the rest of factory.yaml byte-equal', () => {
    const r = ok(propose([{ kind: 'setOperation', key: 'dailyRunCap', value: 500 }]));
    expect(r.files.map((f) => f.path)).toEqual(['factory.yaml']);
    const f = r.files[0];
    expect(f?.after).toContain("# The owner's factory (hand-written).");
    expect(f?.after).toContain('profile: 1 # ASF profile 1');
    expect(changedLines(f?.before ?? null, f?.after ?? '')).toEqual(['  operations:', '    dailyRunCap: 500']);
    expect(r.explain).toEqual(['x-asf.operations.dailyRunCap: (unset) → 500']);
    expect(r.loaded.settings).toBeDefined();
  });

  it('setPaused and setAppPaused write the operations block (pausedApps as a flow list)', () => {
    const r = ok(
      propose([
        { kind: 'setPaused', paused: true, reason: 'release freeze' },
        { kind: 'setAppPaused', app: 'web', paused: true },
      ]),
    );
    const doc = parse(r.files[0]?.after ?? '') as { 'x-asf': { operations: unknown } };
    expect(doc['x-asf'].operations).toEqual({ paused: true, pauseReason: 'release freeze', pausedApps: ['web'] });
    expect(r.files[0]?.after).toContain('pausedApps: [web]');
    expect(r.explain).toEqual([
      'x-asf.operations.paused: (unset) → true',
      'x-asf.operations.pauseReason: (unset) → "release freeze"',
      'x-asf.operations.pausedApps: (unset) → ["web"]',
    ]);
  });

  it('setAppPaused false removes the app; an app the tree lacks is refused', () => {
    const paused = treeOf();
    paused.set(
      'factory.yaml',
      enc(
        `${dec(paused.get('factory.yaml'))}`.replace('  profile: 1', '  operations: {pausedApps: [web]}\n  profile: 1'),
      ),
    );
    const r = ok(propose([{ kind: 'setAppPaused', app: 'web', paused: false }], paused));
    expect((parse(r.files[0]?.after ?? '') as { 'x-asf': { operations: unknown } })['x-asf'].operations).toEqual({
      pausedApps: [],
    });
    expect(rules(propose([{ kind: 'setAppPaused', app: 'nope', paused: true }]))).toEqual(['edit-unknown-target']);
  });

  it('setAppTriggers sets one app’s triggers; an unknown app is refused', () => {
    const r = ok(propose([{ kind: 'setAppTriggers', app: 'web', triggers: ['request', 'ci-failure'] }]));
    expect(changedLines(r.files[0]?.before ?? null, r.files[0]?.after ?? '')).toEqual([
      '          triggers: [request, ci-failure]',
    ]);
    expect(r.explain).toEqual(['app web triggers: ["request"] → ["request","ci-failure"]']);
    expect(rules(propose([{ kind: 'setAppTriggers', app: 'nope', triggers: [] }]))).toEqual(['edit-unknown-target']);
  });

  it('setAutomationEnabled edits the frontmatter only: the body and comments stay byte-equal', () => {
    const files = treeOf(baseSpec(), { 'automations/nightly-deps/automation.md': scanAutomation() });
    const r = ok(propose([{ kind: 'setAutomationEnabled', name: 'nightly-deps', enabled: false }], files));
    expect(r.files.map((f) => f.path)).toEqual(['automations/nightly-deps/automation.md']);
    const after = r.files[0]?.after ?? '';
    expect(after.endsWith('---\nThe body stays exactly as written.\n')).toBe(true);
    expect(after).toContain('# nightly dependency scan');
    expect(after).toContain('enabled: false');
    expect(r.explain).toEqual(['automations/nightly-deps enabled: true → false']);
    // Enabling an automation that is on (absent is on) changes nothing.
    expect(rules(propose([{ kind: 'setAutomationEnabled', name: 'nightly-deps', enabled: true }], files))).toEqual([
      'edit-no-change',
    ]);
    const off = treeOf(baseSpec(), { 'automations/nightly-deps/automation.md': scanAutomation(false) });
    expect(
      ok(propose([{ kind: 'setAutomationEnabled', name: 'nightly-deps', enabled: true }], off)).files[0]?.after,
    ).toContain('enabled: true');
  });

  it('the whole resulting tree is validated before anything is proposed', () => {
    // A1: the operations schema bounds.
    expect(rules(propose([{ kind: 'setOperation', key: 'dailyRunCap', value: 5000 }]))).toContain('x-asf-schema');
    // S27: liveSteps > 1 only in local mode (the base tree has no mode: cloud).
    expect(rules(propose([{ kind: 'setOperation', key: 'liveSteps', value: 2 }]))).toEqual([
      'guardrail.live-steps-mode',
    ]);
    // §6.2: the development automation cannot be switched off.
    expect(rules(propose([{ kind: 'setAutomationEnabled', name: 'development', enabled: false }]))).toEqual([
      'automation-enabled-unsupported',
    ]);
    expect(rules(propose([{ kind: 'setAutomationEnabled', name: 'nope', enabled: false }]))).toEqual([
      'edit-unknown-target',
    ]);
  });

  it('an edit list that changes nothing opens nothing', () => {
    expect(rules(propose([]))).toEqual(['edit-no-change']);
    // A value set to what it is: no byte changes, even where the list was written in another style.
    expect(rules(propose([{ kind: 'setAppTriggers', app: 'web', triggers: ['request'] }]))).toEqual(['edit-no-change']);
    const once = ok(propose([{ kind: 'setOperation', key: 'dailyRunCap', value: 7 }]));
    const again = new Map(treeOf());
    again.set('factory.yaml', enc(once.files[0]?.after ?? ''));
    expect(rules(propose([{ kind: 'setOperation', key: 'dailyRunCap', value: 7 }], again))).toEqual(['edit-no-change']);
  });
});

describe('proposeEdit: odd shapes and repeated edits (review of #206)', () => {
  const withOps = (ops: string) => {
    const t = treeOf();
    const f = dec(t.get('factory.yaml')) ?? '';
    return new Map(t).set(
      'factory.yaml',
      enc(
        f.replace('x-asf:\n  profile: 1 # ASF profile 1', `x-asf:\n  profile: 1 # ASF profile 1\n  operations: ${ops}`),
      ),
    );
  };

  it('x-asf.operations as a scalar or a list is a diagnostic, never a throw', () => {
    for (const ops of ['7', '"off"', '[a, b]']) {
      for (const e of [
        { kind: 'setOperation', key: 'dailyRunCap', value: 5 },
        { kind: 'setPaused', paused: true },
        { kind: 'setAppPaused', app: 'web', paused: true },
      ] as TypedEdit[]) {
        expect(rules(propose([e], withOps(ops))), `${ops} ${e.kind}`).toEqual(['edit-base-invalid']);
      }
    }
  });

  it('x-asf.operations written empty (null) is filled', () => {
    const r = ok(propose([{ kind: 'setOperation', key: 'dailyRunCap', value: 5 }], withOps('')));
    expect((parse(r.files[0]?.after ?? '') as { 'x-asf': { operations: unknown } })['x-asf'].operations).toEqual({
      dailyRunCap: 5,
    });
  });

  it('two edits of one setting: one row, from the tree’s value to the last', () => {
    const r = ok(
      propose([
        { kind: 'setOperation', key: 'dailyRunCap', value: 5 },
        { kind: 'setOperation', key: 'dailyRunCap', value: 9 },
        { kind: 'setPaused', paused: true, reason: 'a' },
        { kind: 'setOperation', key: 'pauseReason', value: 'b' },
      ]),
    );
    expect(r.explain).toEqual([
      'x-asf.operations.dailyRunCap: (unset) → 9',
      'x-asf.operations.paused: (unset) → true',
      'x-asf.operations.pauseReason: (unset) → "b"',
    ]);
  });
});

describe('checkDeclared (§7.6: the writer refuses any diff outside the declared paths; S1, S22)', () => {
  const base = treeOf(baseSpec(), { 'automations/nightly-deps/automation.md': scanAutomation() });
  const factory = parse(dec(base.get('factory.yaml')) ?? '') as Record<string, unknown>;
  // The base factory.yaml as `stringify` lays it out, so a tamper changes only the lines it means to.
  const before = new Map(base).set('factory.yaml', enc(stringify(factory)));
  const withFactory = (edit: (f: Record<string, unknown>) => void) => {
    const f = structuredClone(factory);
    edit(f);
    const m = new Map(before);
    m.set('factory.yaml', enc(stringify(f)));
    return m;
  };
  const xaOf = (f: Record<string, unknown>) => f['x-asf'] as Record<string, unknown>;
  const webOf = (f: Record<string, unknown>): Record<string, unknown> => {
    const repos = f.repositories as Record<string, Record<string, Record<string, Record<string, unknown>>>>[];
    return repos[1]?.['x-asf']?.apps?.web as Record<string, unknown>;
  };

  /** One sample edit of every kind (the S22 table runs over all of them). */
  const SAMPLES: Record<(typeof TYPED_EDIT_KINDS)[number], TypedEdit> = {
    setOperation: { kind: 'setOperation', key: 'dailyRunCap', value: 3 },
    setPaused: { kind: 'setPaused', paused: true, reason: 'x' },
    setAppPaused: { kind: 'setAppPaused', app: 'web', paused: true },
    setAutomationEnabled: { kind: 'setAutomationEnabled', name: 'nightly-deps', enabled: false },
    setAppTriggers: { kind: 'setAppTriggers', app: 'web', triggers: ['request'] },
    addApp: {
      kind: 'addApp',
      app: 'shop',
      repo: { owner: 'acme', name: 'shop' },
      level: 2,
      report: {} as OnboardReport,
      key: 'FAC-1',
    },
  };

  /** Every never-a-TypedEdit slot of §7.6 (and the other files), changed in a copy of the tree. */
  const TAMPERS: [string, () => Map<string, Uint8Array>][] = [
    [
      'x-asf.policy',
      () =>
        withFactory((f) => {
          xaOf(f).policy = { levels: { ship: ['@acme/x'] } };
        }),
    ],
    [
      'x-asf.deployment',
      () =>
        withFactory((f) => {
          xaOf(f).deployment = { mode: 'local' };
        }),
    ],
    [
      'x-asf.models',
      () =>
        withFactory((f) => {
          (xaOf(f).models as Record<string, unknown>).monthlyBudgetUsd = 9;
        }),
    ],
    [
      'x-asf.packs',
      () =>
        withFactory((f) => {
          xaOf(f).packs = {};
        }),
    ],
    [
      'x-asf.operations.liveSteps (another key)',
      () =>
        withFactory((f) => {
          xaOf(f).operations = { liveSteps: 2 };
        }),
    ],
    [
      'workerDefaults',
      () =>
        withFactory((f) => {
          (f.workerDefaults as Record<string, unknown>).runner = 'x';
        }),
    ],
    [
      'secrets',
      () =>
        withFactory((f) => {
          f.secrets = ['NPM_READ_TOKEN'];
        }),
    ],
    [
      'networkPolicy',
      () =>
        withFactory((f) => {
          f.networkPolicy = { allowedHosts: ['evil.example'] };
        }),
    ],
    [
      'integrations',
      () =>
        withFactory((f) => {
          f.integrations = [{ type: 'slack' }];
        }),
    ],
    [
      'App.credentials',
      () =>
        withFactory((f) => {
          webOf(f).credentials = ['npm-read'];
        }),
    ],
    [
      'App.readers',
      () =>
        withFactory((f) => {
          webOf(f).readers = ['*'];
        }),
    ],
    [
      'another app’s triggers',
      () =>
        withFactory((f) => {
          webOf(f).reviews = 'optional';
        }),
    ],
    [
      'runners/**',
      () => {
        const m = new Map(before);
        m.set('runners/sandbox.yaml', enc('platform: {os: linux}\n'));
        return m;
      },
    ],
    [
      'webhooks/**',
      () => {
        const m = new Map(before);
        m.set('webhooks/x.yaml', enc('authMode: none\n'));
        return m;
      },
    ],
    [
      'an automation body',
      () => {
        const m = new Map(before);
        m.set('automations/nightly-deps/automation.md', enc(scanAutomation().replace('exactly', 'not')));
        return m;
      },
    ],
    [
      'a removed file',
      () => {
        const m = new Map(before);
        m.delete('stages/build.md');
        return m;
      },
    ],
  ];

  it.each(TAMPERS)('%s changed alongside any typed edit is refused (edit-outside-declared)', (_, tamper) => {
    const after = tamper();
    for (const kind of TYPED_EDIT_KINDS) {
      const found = checkDeclared(before, after, declaredOf(SAMPLES[kind])).map((d) => d.code);
      expect(found, kind).toContain('edit-outside-declared');
    }
  });

  it('a misbehaving edit that writes beside its slot is refused, however it was applied', () => {
    const declared: Declared[] = declaredOf({ kind: 'setOperation', key: 'dailyRunCap', value: 3 });
    const fine = withFactory((f) => {
      xaOf(f).operations = { dailyRunCap: 3 };
    });
    expect(checkDeclared(before, fine, declared)).toEqual([]);
    const beside = withFactory((f) => {
      xaOf(f).operations = { dailyRunCap: 3, paused: false };
    });
    expect(checkDeclared(before, beside, declared).map((d) => d.code)).toEqual(['edit-outside-declared']);
  });

  it('a line re-laid-out beside the edit (same meaning) is refused too: bytes outside the edit stay', () => {
    const declared: Declared[] = declaredOf({ kind: 'setOperation', key: 'dailyRunCap', value: 3 });
    const text = stringify({ ...factory, 'x-asf': { ...xaOf(factory), operations: { dailyRunCap: 3 } } });
    const relaid = new Map(before).set(
      'factory.yaml',
      enc(text.replace('name: ', 'name: "').replace(/^(name: ".*)$/m, '$1"')),
    );
    expect(dec(relaid.get('factory.yaml'))).toMatch(/^name: ".*"$/m);
    const found = checkDeclared(before, relaid, declared);
    expect(found.map((d) => d.code)).toEqual(['edit-outside-declared']);
    expect(found[0]?.message).toContain('no edit needs it');
    // A comment rewritten on the line next to a real edit (one run of changed lines): refused per line.
    const lines = text.split('\n');
    const at = lines.indexOf('  operations:') - 1;
    const plain = dec(before.get('factory.yaml')) ?? '';
    const prev = lines[at] as string;
    expect(plain.split('\n')).toContain(prev);
    const commented = new Map(before).set('factory.yaml', enc(plain.replace(`${prev}\n`, `${prev} # ours\n`)));
    lines[at] = `${prev} # rewritten`;
    const edited = new Map(before).set('factory.yaml', enc(lines.join('\n')));
    const perLine = checkDeclared(commented, edited, declared);
    expect(perLine.map((d) => d.code)).toEqual(['edit-outside-declared']);
    expect(perLine[0]?.message).toContain('no edit needs it');
    lines[at] = `${prev} # ours`;
    expect(checkDeclared(commented, new Map(before).set('factory.yaml', enc(lines.join('\n'))), declared)).toEqual([]);
    // Line endings are bytes too.
    const crlf = new Map(before).set('factory.yaml', enc(text.replaceAll('\n', '\r\n')));
    expect(checkDeclared(before, crlf, declared).map((d) => d.code)).toEqual(['edit-outside-declared']);
  });

  it('a new file may only be added: an existing one is refused, an unlisted one too', () => {
    const declared = declaredOf(SAMPLES.addApp);
    const report = new Map(before);
    report.set('x-asf/onboarding/shop/report.md', enc('# r\n'));
    expect(checkDeclared(before, report, declared)).toEqual([]);
    expect(
      checkDeclared(report, new Map([...report, ['x-asf/onboarding/shop/report.md', enc('# s\n')]]), declared).map(
        (d) => d.code,
      ),
    ).toEqual(['edit-outside-declared']);
    const other = new Map(report);
    other.set('skills/evil/SKILL.md', enc('x'));
    expect(checkDeclared(before, other, declared).map((d) => d.code)).toEqual(['edit-outside-declared']);
  });

  it('every typed edit writes only `factory.yaml`, an automation, the onboarding report and its two skill drafts', () => {
    const allowed = [
      /^factory\.yaml$/,
      /^automations\/[a-z0-9-]+\/automation\.md$/,
      /^x-asf\/onboarding\/[a-z0-9-]+\/report\.md$/,
      /^skills\/conventions\/SKILL\.md$/,
      /^skills\/verify-[a-z0-9-]+\/SKILL\.md$/,
    ];
    const withDrafts: TypedEdit = {
      ...(SAMPLES.addApp as Extract<TypedEdit, { kind: 'addApp' }>),
      drafts: { 'skills/conventions/SKILL.md': 'x', 'skills/verify-shop/SKILL.md': 'y' },
    };
    for (const e of [...Object.values(SAMPLES), withDrafts]) {
      for (const d of declaredOf(e))
        expect(
          allowed.some((re) => re.test(d.file)),
          d.file,
        ).toBe(true);
    }
  });
});

describe('addApp (§7.6 onboarding on the writer; S24, inv-26)', () => {
  const report: OnboardReport = {
    level: 2,
    secretFindings: 0,
    baseline: { build: true, failing: 0, flaky: 1 },
    commands: [{ kind: 'test', command: 'pnpm test' }],
    gaps: [],
    agentsMd: ['AGENTS.md'],
  } as OnboardReport;
  const edit = (over: Partial<Extract<TypedEdit, { kind: 'addApp' }>> = {}): TypedEdit => ({
    kind: 'addApp',
    app: 'shop',
    repo: { owner: 'acme', name: 'shop' },
    level: 2,
    report,
    key: 'FAC-12',
    serviceGaps: [],
    ...over,
  });

  it('adds a repository entry with exactly the level’s triggers, and the report', () => {
    for (const level of [1, 2, 3, 4] as const) {
      const r = ok(propose([edit({ level, report: { ...report, level: Math.min(level, 2) } as OnboardReport })]));
      expect(r.files.map((f) => f.path)).toEqual(['factory.yaml', 'x-asf/onboarding/shop/report.md']);
      expect(r.loaded.config.apps.shop?.triggers ?? []).toEqual([...LEVEL_TRIGGERS[level]]);
      expect(r.files[1]?.before).toBeNull();
      expect(r.files[1]?.after).toContain(`- Level: ${level} (`);
    }
  });

  it('adds to the existing repository entry when the repo is listed', () => {
    // Same repo and path is the legacy app-repo-duplicate refusal; at another path it is added.
    expect(rules(propose([edit({ repo: { owner: 'acme', name: 'web' }, app: 'web-admin' })]))).toEqual([
      'guardrail.app-repo-duplicate',
    ]);
    const spec = baseSpec();
    appOf(spec, 'web').path = 'apps/web';
    const r = ok(propose([edit({ repo: { owner: 'acme', name: 'web' }, app: 'web-admin' })], treeOf(spec)));
    const repos = (parse(r.files[0]?.after ?? '') as { repositories: { name: string; 'x-asf': { apps: object } }[] })
      .repositories;
    expect(repos.map((x) => x.name)).toEqual(['factory-control', 'web']);
    expect(Object.keys(repos[1]?.['x-asf'].apps ?? {})).toEqual(['web', 'web-admin']);
  });

  it('reviews: optional only when the service read it so', () => {
    const r = ok(propose([edit({ reviews: 'optional' })]));
    expect(r.loaded.config.policy.apps.shop?.reviews).toBe('optional');
    expect(r.files[0]?.after).toContain('reviews: optional');
  });

  it('writes the accepted colour and related apps into the entry; absent, neither key', () => {
    const r = ok(propose([edit({ display: { color: 'amber' }, related: ['web', 'console'] })]));
    expect(r.loaded.config.apps.shop?.display).toEqual({ color: 'amber' });
    expect(r.loaded.config.apps.shop?.related).toEqual(['web', 'console']);
    expect(r.files[0]?.after).toContain('related: [web, console]');
    const none = ok(propose([edit()])).loaded.config.apps.shop ?? {};
    expect(Object.hasOwn(none, 'display')).toBe(false);
    expect(Object.hasOwn(none, 'related')).toBe(false);
  });

  it('refuses a related app the factory does not list, itself, twice, or a colour not in the list', () => {
    expect(rules(propose([edit({ related: ['ghost'] })]))).toEqual(['guardrail.app-related']);
    expect(rules(propose([edit({ related: ['shop'] })]))).toEqual(['guardrail.app-related']);
    expect(rules(propose([edit({ related: ['web', 'web'] })]))).toEqual(['onboard.input-invalid']);
    expect(rules(propose([edit({ display: { color: 'pink' as 'blue' } })]))).toEqual(['onboard.input-invalid']);
  });

  it('level 1 marks the app untested (no auto-accept, no auto-merge); other levels do not', () => {
    const one = ok(
      propose([edit({ level: 1, report: { ...report, level: 1 } as OnboardReport, reviews: 'optional' })]),
    );
    expect(one.loaded.config.policy.apps.shop).toEqual({ triggers: ['request'], reviews: 'optional', untested: true });
    expect(one.files[1]?.after).toContain('may not be checked by tests');
    expect(ok(propose([edit()])).loaded.config.policy.apps.shop).not.toHaveProperty('untested');
  });

  it('refuses what renderOnboarding refused', () => {
    expect(rules(propose([edit({ app: 'web' })]))).toEqual(['onboard.app-exists']);
    expect(rules(propose([edit({ app: 'Bad_Name' })]))).toEqual(['onboard.app-name']);
    expect(rules(propose([edit({ level: 1 })]))).toEqual(['onboard.level-mismatch']);
    expect(rules(propose([edit({ report: { ...report, secretFindings: 1 } })]))).toEqual(['onboard.secret-finding']);
    expect(rules(propose([edit({ key: 'not a key' })]))).toEqual(['onboard.input-invalid']);
    expect(rules(propose([edit({ report: { ...report, gaps: ['a‮b'] } })]))).toEqual(['onboard.hidden-text']);
    expect(rules(propose([edit({ drafts: { 'skills/other/SKILL.md': 'x' } })]))).toEqual(['onboard.input-invalid']);
    const withReport = treeOf(baseSpec(), { 'x-asf/onboarding/shop/report.md': '# old\n' });
    expect(rules(propose([edit()], withReport))).toEqual(['onboard.app-exists']);
  });

  it('adds the drafts the tree lacks, and validates them as local skills', () => {
    const drafts = {
      'skills/verify-shop/SKILL.md': '---\nname: verify-shop\ndescription: How to check shop.\n---\n# Verify shop\n',
    };
    const r = ok(propose([edit({ drafts })]));
    expect(r.files.map((f) => f.path)).toEqual([
      'factory.yaml',
      'skills/verify-shop/SKILL.md',
      'x-asf/onboarding/shop/report.md',
    ]);
  });
});
