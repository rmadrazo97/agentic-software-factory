// plan-ofs WP2a (§6.2, P3): the profile table as A2 applies it to documents. An unclassified leaf is
// refused; profile 1 refuses every `x-` key except `x-asf` at its attachment points
// (`foreign-extension`); refused leaves are `unsupported-in-profile`.
import { describe, expect, it } from 'vitest';
import { checkProfile, classify, PROFILE_TABLE, type ProfileTable } from './profile-table.js';

/** A minimal factory.yaml in the §4.2 shape: every leaf it holds is enforced or inert. */
const FACTORY = {
  schemaVersion: '0.1',
  name: 'owner-factory',
  description: "The owner's local factory.",
  codeForges: ['github'],
  repositories: [
    {
      owner: 'acme',
      name: 'web',
      'x-asf': {
        apps: {
          web: { path: '.', triggers: ['request'], readers: ['console'], toolchains: { node: 24 } },
          'x-web': { path: 'x' },
        },
      },
    },
  ],
  secrets: ['NPM_READ_TOKEN'],
  networkPolicy: { allowedHosts: [], 'x-asf': { packageMirrors: true } },
  integrations: [{ type: 'slack', 'x-asf': { history: false } }],
  workerDefaults: {
    harness: {
      type: 'claude-code',
      model: 'tier/standard',
      auth: { source: 'environment' },
      'x-asf': { version: '2.1.30', digests: {} },
    },
    runner: 'sandbox',
    secrets: ['NPM_READ_TOKEN'],
    'x-asf': { limits: { maxTurns: 80, timeoutMinutes: 60 } },
  },
  blueprint: {
    worker: 'foreman',
    start: { to: 'triage' },
    stages: {
      triage: {
        displayName: 'Triage',
        worker: 'triage',
        prompt: { file: 'stages/triage.md' },
        outputs: 'route: direct, brief, spec or program.',
        'x-asf': { compose: ['prompt', 'body', 'skill:core-kit-triage'] },
        gates: { accept: { when: 'asf:no-standing-accept-rule', prompt: 'Accept it?', outputs: 'accepted' } },
        to: [
          { stage: 'end', when: 'asf:declined' },
          { stage: 'build', when: 'asf:route-direct-or-brief' },
        ],
      },
      build: { worker: 'implement', prompt: { file: 'stages/build.md' }, 'x-asf': { compose: ['prompt'] }, to: 'end' },
    },
  },
  'x-asf': {
    profile: 1,
    packs: { core: { git: 'https://github.com/acme/asf', ref: 'v0.9.0', path: 'packs/core' } },
    skills: ['core:verify'],
    models: { provider: 'anthropic', tiers: { 'tier/standard': 'model-1' }, monthlyBudgetUsd: 200 },
    policy: {
      levels: { ship: ['@acme/owners'] },
      mergeTiers: { autoMerge: { paths: ['docs/**'], maxLines: 40, mode: 'report-only' } },
      reviewAgent: { fixOn: ['high', 'medium'] },
    },
    deployment: { mode: 'local', clientWork: false, accept: { url: 'https://a.example', oauthClient: 'acc' } },
    operations: { paused: false, pausedApps: [], dailyRunCap: 1000, liveSteps: 1 },
  },
};

const codes = (ds: { code: string; path?: string }[]) => ds.map((d) => `${d.code} ${d.path ?? ''}`.trim());

describe('plan-ofs §6.2 A2: the profile table applied to documents', () => {
  it('accepts the §4.2-shaped factory.yaml (every leaf enforced or inert)', () => {
    expect(checkProfile('factory.schema.json', FACTORY, 'factory.yaml')).toEqual([]);
  });

  it('accepts networkPolicy: null (open egress, written explicitly)', () => {
    expect(checkProfile('factory.schema.json', { ...FACTORY, networkPolicy: null }, 'factory.yaml')).toEqual([]);
  });

  it('refuses refused leaves and subtrees with unsupported-in-profile, naming the leaf', () => {
    const doc = {
      ...FACTORY,
      repositories: [{ owner: 'acme', name: 'web', deferred: true }],
      networkPolicy: { deniedHosts: ['evil.example'] },
      mcpServers: { files: { command: 'x' } },
      workerDefaults: {
        ...FACTORY.workerDefaults,
        harness: { ...FACTORY.workerDefaults.harness, reasoningLevel: 'high' },
      },
    };
    expect(codes(checkProfile('factory.schema.json', doc, 'factory.yaml'))).toEqual([
      'unsupported-in-profile repositories[].deferred',
      'unsupported-in-profile networkPolicy.deniedHosts[]',
      'unsupported-in-profile workerDefaults.harness.reasoningLevel',
      'unsupported-in-profile mcpServers',
    ]);
  });

  it.each([
    ['ship', ['@acme/marketing', '@acme/legal']],
    ['build', ['*']],
    ['ship', []],
  ])("refuses an area's own teams (%s: %j): nothing reads them, so they would restrict nobody", (level, teams) => {
    const withArea = (area: object) => ({
      ...FACTORY,
      'x-asf': { ...FACTORY['x-asf'], policy: { ...FACTORY['x-asf'].policy, areas: [area] } },
    });
    const area = { paths: ['billing/**'], maxTier: 'full-review' };
    expect(checkProfile('factory.schema.json', withArea(area), 'factory.yaml')).toEqual([]);
    const found = checkProfile('factory.schema.json', withArea({ ...area, [level]: teams }), 'factory.yaml');
    expect(found.map((d) => d.code)).toEqual(['unsupported-in-profile']);
    expect(found[0]?.path).toContain(`policy.areas[].${level}`);
    expect(`${found[0]?.message} ${found[0]?.fix ?? ''}`).toContain('maxTier: full-review');
  });

  it('refuses a refused leaf even when empty ([] or {})', () => {
    expect(codes(checkProfile('factory.schema.json', { ...FACTORY, mcpServers: {} }, 'factory.yaml'))).toEqual([
      'unsupported-in-profile mcpServers',
    ]);
    expect(
      codes(checkProfile('worker.schema.json', { workerRole: 'custom', spawnableBy: [] }, 'workers/a/worker.md')),
    ).toEqual(['unsupported-in-profile spawnableBy']);
  });

  it('refuses the refused leaves of the deployment block (host bindings never live in code)', () => {
    const doc = {
      ...FACTORY,
      'x-asf': {
        ...FACTORY['x-asf'],
        deployment: { mode: 'local', organisation: 'acme', seatBox: { sshTarget: 'a@b' } },
      },
    };
    expect(codes(checkProfile('factory.schema.json', doc, 'factory.yaml'))).toEqual([
      'unsupported-in-profile x-asf.deployment.organisation',
      'unsupported-in-profile x-asf.deployment.seatBox',
    ]);
  });

  it('accepts the code-half keys §7.1 puts in x-asf.deployment (rows 10, 18, 35); keeps pages.*.file and accept.listen refused', () => {
    const deployment = {
      mode: 'local',
      clientWork: false,
      environment: 'production',
      spikeS3: { settingsMayLoadMidRun: false },
      credentials: [{ name: 'npm-read', kind: 'run', secret: 'NPM_READ_TOKEN', host: 'registry.npmjs.org' }],
    };
    const doc = (d: object) => ({ ...FACTORY, 'x-asf': { ...FACTORY['x-asf'], deployment: d } });
    expect(codes(checkProfile('factory.schema.json', doc(deployment), 'factory.yaml'))).toEqual([]);
    const refused = {
      ...deployment,
      pages: { ours: { url: 'https://p.example/a', file: '/k/p' }, client: { url: 'https://p.example/b' } },
      accept: { url: 'https://a.example', oauthClient: 'acc', listen: { host: '127.0.0.1', port: 7463 } },
    };
    expect(codes(checkProfile('factory.schema.json', doc(refused), 'factory.yaml'))).toEqual([
      'unsupported-in-profile x-asf.deployment.pages.ours.file',
      'unsupported-in-profile x-asf.deployment.accept.listen.host',
      'unsupported-in-profile x-asf.deployment.accept.listen.port',
    ]);
  });

  it('accepts a model key secretRef in x-asf.deployment (a name, not a value) and refuses its key file', () => {
    const doc = (d: object) => ({ ...FACTORY, 'x-asf': { ...FACTORY['x-asf'], deployment: d } });
    const refs = { modelKey: { secretRef: 'anthropic-key' }, openrouterKey: { secretRef: 'openrouter-key' } };
    expect(codes(checkProfile('factory.schema.json', doc(refs), 'factory.yaml'))).toEqual([]);
    const files = { modelKey: { file: '/k/m', secretRef: 'm' }, openrouterKey: { file: '/k/o', secretRef: 'o' } };
    expect(codes(checkProfile('factory.schema.json', doc(files), 'factory.yaml'))).toEqual([
      'unsupported-in-profile x-asf.deployment.modelKey.file',
      'unsupported-in-profile x-asf.deployment.openrouterKey.file',
    ]);
  });

  it('reports prototype-named keys (constructor, toString, __proto__) instead of throwing', () => {
    // JSON.parse makes `__proto__` an own key; an object literal would set the prototype instead.
    const withKeys = (base: object): Record<string, unknown> =>
      JSON.parse(
        JSON.stringify({ ...base, constructor: 1, toString: 'x', hasOwnProperty: {} }).replace(
          /^\{/,
          '{"__proto__":{"a":1},',
        ),
      ) as Record<string, unknown>;
    const factoryDoc = withKeys(FACTORY);
    factoryDoc['x-asf'] = withKeys(FACTORY['x-asf']);
    expect(codes(checkProfile('factory.schema.json', factoryDoc, 'factory.yaml')).sort()).toEqual(
      [
        'unsupported-in-profile __proto__',
        'unsupported-in-profile constructor',
        'unsupported-in-profile hasOwnProperty',
        'unsupported-in-profile toString',
        'unsupported-in-profile x-asf.__proto__',
        'unsupported-in-profile x-asf.constructor',
        'unsupported-in-profile x-asf.hasOwnProperty',
        'unsupported-in-profile x-asf.toString',
      ].sort(),
    );
    expect(
      codes(checkProfile('worker.schema.json', withKeys({ workerRole: 'custom' }), 'workers/a/worker.md')).sort(),
    ).toEqual(
      [
        'unsupported-in-profile __proto__',
        'unsupported-in-profile constructor',
        'unsupported-in-profile hasOwnProperty',
        'unsupported-in-profile toString',
      ].sort(),
    );
    // Under a map (`models.tiers.*`) such a key is an ordinary map key: no throw, no diagnostic.
    const tiers = JSON.parse('{"constructor":"m","toString":"m","__proto__":"m"}') as Record<string, string>;
    const mapDoc = { ...FACTORY, 'x-asf': { ...FACTORY['x-asf'], models: { ...FACTORY['x-asf'].models, tiers } } };
    expect(checkProfile('factory.schema.json', mapDoc, 'factory.yaml')).toEqual([]);
  });

  it('refuses a whole scorer or benchmark document', () => {
    expect(codes(checkProfile('scorer.schema.json', { name: 's' }, 'scorers/s/scorer.md'))).toEqual([
      'unsupported-in-profile (root)',
    ]);
  });

  it('follows a nested blueprint scope back to the stage rows (the schema recursion)', () => {
    const nested = {
      ...FACTORY,
      blueprint: {
        worker: 'foreman',
        start: { to: 'outer' },
        stages: {
          outer: {
            worker: 'w',
            start: { to: 'inner' },
            stages: { inner: { worker: 'v', prompt: 'do it', to: 'end', inputs: 'x' } },
            to: 'end',
          },
        },
      },
    };
    expect(checkProfile('factory.schema.json', nested, 'factory.yaml')).toEqual([]);
  });
});

describe('plan-ofs P3: a leaf without a row is refused', () => {
  it('classify: a path with no row and no refused subtree above it is refused and marked unclassified', () => {
    expect(classify('factory.schema.json', 'notALeaf')).toEqual({ class: 'refused', unclassified: true });
    expect(classify('factory.x-asf.schema.json', 'policy.newSwitch')).toEqual({ class: 'refused', unclassified: true });
  });

  it('a real leaf whose row is missing from the table is refused, by classify and by checkProfile', () => {
    const doc = PROFILE_TABLE['worker-defaults.x-asf.schema.json'];
    const without: ProfileTable = {
      ...PROFILE_TABLE,
      'worker-defaults.x-asf.schema.json': { ...doc, rows: doc.rows.filter((r) => r.path !== 'limits.maxTurns') },
    };
    expect(classify('worker-defaults.x-asf.schema.json', 'limits.maxTurns').class).toBe('enforced');
    expect(classify('worker-defaults.x-asf.schema.json', 'limits.maxTurns', without)).toEqual({
      class: 'refused',
      unclassified: true,
    });
    const ds = checkProfile('factory.schema.json', FACTORY, 'factory.yaml', without);
    expect(codes(ds)).toEqual(['unsupported-in-profile workerDefaults.x-asf.limits.maxTurns']);
    expect(ds[0]?.message).toContain('unclassified leaves are refused');
  });

  it('an unknown key in a document is refused (no row)', () => {
    expect(
      codes(checkProfile('runner.schema.json', { platform: { os: 'linux', gpu: true } }, 'runners/s.yaml')),
    ).toEqual(['unsupported-in-profile platform.gpu']);
  });
});

describe('plan-ofs §6.2: foreign extensions (fail closed)', () => {
  it('refuses an x- key other than x-asf, at the root and in any OFS object', () => {
    const doc = {
      ...FACTORY,
      'x-warp': { environment: 'prod' },
      repositories: [{ ...FACTORY.repositories[0], 'x-github': { private: true } }],
      workerDefaults: { ...FACTORY.workerDefaults, harness: { ...FACTORY.workerDefaults.harness, 'x-claude': {} } },
    };
    const ds = checkProfile('factory.schema.json', doc, 'factory.yaml');
    expect(codes(ds)).toEqual([
      'foreign-extension repositories[].x-github',
      'foreign-extension workerDefaults.harness.x-claude',
      'foreign-extension x-warp',
    ]);
    expect(ds.every((d) => d.layer === 'subset' && d.severity === 'error')).toBe(true);
  });

  it('refuses x-asf where profile 1 attaches no x-asf block', () => {
    const doc = {
      ...FACTORY,
      workerDefaults: {
        ...FACTORY.workerDefaults,
        harness: { ...FACTORY.workerDefaults.harness, auth: { source: 'environment', 'x-asf': {} } },
      },
    };
    expect(codes(checkProfile('factory.schema.json', doc, 'factory.yaml'))).toEqual([
      'foreign-extension workerDefaults.harness.auth.x-asf',
    ]);
    expect(codes(checkProfile('webhook.schema.json', { secretName: 'H', 'x-other': 1 }, 'webhooks/h.yaml'))).toEqual([
      'foreign-extension x-other',
    ]);
  });

  it('refuses an x- key nested inside an x-asf block (x-asf has no nested x- keys)', () => {
    const doc = { ...FACTORY, 'x-asf': { ...FACTORY['x-asf'], 'x-extra': true } };
    expect(codes(checkProfile('factory.schema.json', doc, 'factory.yaml'))).toEqual([
      'foreign-extension x-asf.x-extra',
    ]);
    expect(
      codes(
        checkProfile('worker.schema.json', { workerRole: 'custom', 'x-asf': { pack: 'core', 'x-tools': [] } }, 'w'),
      ),
    ).toEqual(['foreign-extension x-asf.x-tools']);
  });

  it('a map key that happens to start with x- (an app named x-web) is a name, not an extension', () => {
    expect(checkProfile('factory.schema.json', FACTORY, 'factory.yaml')).toEqual([]);
    expect(Object.keys(FACTORY.repositories[0]?.['x-asf'].apps ?? {})).toContain('x-web');
  });
});
