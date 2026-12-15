// plan-ofs WP6c (§11.1, §10 S19, §14.4 `ofs-migrate`): `factory migrate` through the CLI, with the
// person's own git, over the parity corpus (`packages/factory/test/corpus/<name>/`). Every pack is
// published to the FakeForge as the R1 tag ships it (`ofsPackFiles`), and the CLI's git reaches the
// pack repos through per-URL `insteadOf` rewrites: nothing touches the network. migrate never talks
// to a service; every file it reads or writes is in this test's temp folders.
//
// §11.1's precondition is played first: the legacy pins are bumped to the R1 tag (and a legacy lock is
// rewritten by the legacy `factory install --update`), so migration changes no pack version.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HostConfigSchema, LEGACY_DEPLOY_KEYS, LOCAL_FILES, type Repo } from '@asf/api';
import { type CliDeps, main, makeGit, realDeps } from '@asf/cli';
import { normaliseForParity } from '@asf/factory';
import { FAKE_CLAUDE_EDIT_FILE, FakeForge } from '@asf/seams/fakes';
import { loadServiceConfig, loadStart } from '@asf/service';
import { readAppliedSettings, readFactoryFormat } from '@asf/store';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { dropTemplates, hasDatabase } from './support/db.js';
import { CORPUS_DIR, corpusNames, readDir } from './support/ofs-parity.js';
import { type OfsPackAlias, ofsPackFiles } from './support/pack.js';
import { OWNER, PIN } from './support/repo.js';
import { API_TOKEN, World } from './support/world.js';

const TAG = 'v0.9.0';
const ALIASES: readonly OfsPackAlias[] = ['core', 'security', 'new-product', 'visual'];

let forge: FakeForge;
let home: string;
/** Pack URL → its bare origin, for the CLI's `insteadOf` rewrites. */
const origins = new Map<string, string>();

async function publish(repo: Repo, files: Record<string, string>): Promise<void> {
  await forge.addPackRepo(repo, files, TAG);
  origins.set(`https://github.com/${repo.owner}/${repo.name}`, forge.originDir(repo));
}

beforeAll(async () => {
  forge = new FakeForge();
  home = await mkdtemp(join(tmpdir(), 'asf-ofs-migrate-home-'));
  for (const alias of ALIASES) await publish({ owner: 'asf-packs', name: alias }, ofsPackFiles(alias));
  // `local-default` pins core and visual from folders of one repo (`path: packs/<alias>`).
  const mono: Record<string, string> = {};
  for (const alias of ['core', 'visual'] as const) {
    for (const [p, t] of Object.entries(ofsPackFiles(alias))) mono[`packs/${alias}/${p}`] = t;
  }
  await publish({ owner: 'acme-tools', name: 'agentic-factory' }, mono);
  // The follow-up's vendored-file cases: the core pack with a header line, or a token, in a worker.
  const core = ofsPackFiles('core');
  const worker = 'ofs/workers/foreman/worker.md';
  await publish(
    { owner: 'asf-packs', name: 'core-header' },
    { ...core, [worker]: `${core[worker]}\nAuthorization: Bearer ${'ab12'.repeat(4)}\n` },
  );
  await publish(
    { owner: 'asf-packs', name: 'core-template' },
    { ...core, [worker]: `${core[worker]}\nAuthorization: Bearer $${'{'}TOKEN}\n` },
  );
}, 180_000);

afterAll(async () => {
  await forge.cleanup();
  await rm(home, { recursive: true, force: true });
});

let control: string;
let cfg: string;
let out: string[];
let err: string[];

function deps(): CliDeps {
  const entries = [...origins];
  const gitEnv: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: String(entries.length),
  };
  entries.forEach(([from, origin], i) => {
    gitEnv[`GIT_CONFIG_KEY_${i}`] = `url.file://${origin}.insteadOf`;
    gitEnv[`GIT_CONFIG_VALUE_${i}`] = from;
  });
  return {
    ...realDeps(),
    io: {
      out: (t) => out.push(t),
      err: (t) => err.push(t),
      prompt: async () => null,
      isInteractive: () => false,
    },
    env: { ASF_DETAIL: '1', PATH: process.env.PATH, HOME: home },
    homeDir: home,
    cwd: control,
    git: makeGit(gitEnv),
    openFile: async () => false,
  };
}

const run = (...argv: string[]) => main(argv, deps());
const printed = () => [...out, ...err].join('\n');

beforeEach(async () => {
  control = await mkdtemp(join(tmpdir(), 'asf-ofs-migrate-control-'));
  cfg = await mkdtemp(join(tmpdir(), 'asf-ofs-migrate-cfg-'));
  out = [];
  err = [];
});
afterEach(async () => {
  await rm(control, { recursive: true, force: true });
  await rm(cfg, { recursive: true, force: true });
});

/** Every file under `dir` (relative, sorted), with its text. */
function tree(dir: string): Map<string, string> {
  try {
    statSync(dir);
  } catch {
    return new Map();
  }
  return readDir(dir);
}

/** §11.1's precondition: the legacy pins at the R1 tag (the corpus pins older tags). */
const bumpPins = (text: string): string => text.replace(/ref: v0\.(1\.0|8\.1)\b/g, `ref: ${TAG}`);

interface Placed {
  name: string;
  controlRepo: string;
  servicePath: string;
  hostPath: string;
  serviceText: string;
}

/** The corpus entry's legacy checkout in `control`, its service.yaml and setup state in `cfg`. */
async function place(name: string): Promise<Placed> {
  const dir = join(CORPUS_DIR, name);
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as { controlRepo: string };
  await cp(join(dir, 'legacy', '.factory'), join(control, '.factory'), { recursive: true });
  const fy = join(control, '.factory', 'factory.yaml');
  await writeFile(fy, bumpPins(await readFile(fy, 'utf8')));
  const serviceText = readFileSync(join(dir, 'service.yaml'), 'utf8');
  const servicePath = join(cfg, 'service.yaml');
  await writeFile(servicePath, serviceText, { mode: 0o600 });
  await chmod(servicePath, 0o600);
  try {
    await cp(join(dir, 'setup'), join(cfg, 'setup'), { recursive: true });
  } catch {
    // no setup state in this entry
  }
  // A legacy lock is rewritten by the legacy install at the bumped pins (§11.1 step 1 of the precondition).
  if (readdirSync(join(control, '.factory')).includes('factory.lock')) {
    expect(await run('install', '--update'), printed()).toBe(0);
    out.length = 0;
    err.length = 0;
  }
  return { name, controlRepo: meta.controlRepo, servicePath, hostPath: join(cfg, 'host.yaml'), serviceText };
}

const migrate = (p: Placed, ...flags: string[]) =>
  run('migrate', '--control-repo', p.controlRepo, '--host', p.hostPath, ...flags);

/**
 * What `factory migrate` does with each corpus entry on this release. `migrates`: plan, write and
 * idempotence below. Otherwise the refusal it must print (stderr), and nothing may be written.
 * Each refusal names the reason; the merge refusals are WP6b's (asked in the WP6c PR).
 */
const OUTCOME: Readonly<Record<string, 'migrates' | RegExp>> = {
  autonomy: 'migrates',
  'decision-doors': 'migrates',
  'local-default': 'migrates',
  // §11.1 step 1: the legacy loader refuses these trees.
  'e2e-ah-pack-url': /the legacy tree is not valid/,
  'e2e-bg-egress-open-seat': /the legacy tree is not valid/,
  'e2e-bi-isolation-container': /the legacy tree is not valid/,
  // The profile refuses pages.*.file and accept.listen (#199 Q2), before the merge is reached.
  'cloud-e2b-seat': /does not load as the service would apply it/,
  // WP6b's start merge cannot carry these yet: a key route, webhook hook sources.
  'e2e-x1-anthropic-api': /would not start: .*workerDefaults\.harness\.auth\.secretName/,
  'key-route': /would not start: .*workerDefaults\.harness\.auth\.secretName/,
  openrouter: /would not start: .*workerDefaults\.harness\.auth\.secretName/,
  'order-lost': /would not start: .*webhooks/,
  'security-scan': /would not start: .*webhooks/,
  // No deploy block: the merge writes {sandbox: null, proxy: null}, one value with none (WP6c review).
  'v01-fixture': 'migrates',
};

/** What a refusal tells the owner to do next (stderr, after the reason): WP6c review item 6. */
const LATER =
  /stay on the legacy tree: nothing changed, and the service keeps running on it; this is supported in a later release/;
const NEXT: Readonly<Record<string, readonly RegExp[]>> = {
  'cloud-e2b-seat': [LATER, /the legacy key that carries it: service\.yaml deploy\.pages\.client\.file/],
  'e2e-x1-anthropic-api': [LATER, /the legacy key that carries it: models\.yaml plan: api/],
  'key-route': [LATER, /the legacy key that carries it: models\.yaml plan: api/],
  openrouter: [LATER, /the legacy key that carries it: models\.yaml plan: api/],
  'order-lost': [LATER, /the legacy key that carries it: service\.yaml deploy\.hooks\.sources/],
  'security-scan': [LATER, /the legacy key that carries it: service\.yaml deploy\.hooks\.sources/],
};

/** The legacy backup folders `--write` left beside `.factory/`. */
const backups = (): string[] => readdirSync(control).filter((n) => n.startsWith('.factory-legacy-'));

describe('ofs-migrate: every corpus entry (plan, write, idempotence)', () => {
  it('every corpus entry has an expected outcome', () => {
    expect(Object.keys(OUTCOME).sort()).toEqual(corpusNames());
  });

  it.each(corpusNames())(
    '%s',
    async (name) => {
      const p = await place(name);
      const legacyTree = tree(join(control, '.factory'));
      const want = OUTCOME[name];

      // Plan: prints the plan (or the refusal) and writes nothing.
      const planned = await migrate(p);
      expect(tree(join(control, '.factory'))).toEqual(legacyTree);
      expect(tree(cfg).has('host.yaml')).toBe(false);
      expect(tree(control).has('migrate-report.md')).toBe(false);
      if (want !== 'migrates') {
        expect(planned, printed()).toBe(1);
        expect(err.join('\n')).toMatch(want as RegExp);
        for (const next of NEXT[name] ?? []) expect(err.join('\n')).toMatch(next);
        out.length = 0;
        err.length = 0;
        // --write refuses the same way; a parity failure writes only the report, never the tree.
        expect(await migrate(p, '--write')).toBe(1);
        expect(tree(join(control, '.factory'))).toEqual(legacyTree);
        expect(tree(cfg).has('host.yaml')).toBe(false);
        expect(tree(control).has('migrate-report.md')).toBe(false);
        expect(backups()).toEqual([]);
        return;
      }
      expect(planned, printed()).toBe(0);
      expect(out.join('\n')).toContain('migrate plan (nothing written');
      expect(out.join('\n')).toContain('EffectiveConfig and the parsed service config are equal on both sides.');

      // Write: the tree, host.yaml (0600), the report; service.yaml and setup state untouched.
      out.length = 0;
      expect(await migrate(p, '--write'), printed()).toBe(0);
      const written = tree(join(control, '.factory'));
      const golden = tree(join(CORPUS_DIR, name, 'expected-ofs', '.factory'));
      for (const [f, text] of golden) {
        if (f === 'factory.yaml') {
          // install adds `blueprint:`; every other key is convert's golden (pins bumped as above).
          const got = parse(written.get(f) ?? '') as Record<string, unknown>;
          const { blueprint, ...rest } = got;
          expect(blueprint, f).toBeDefined();
          expect(rest, f).toEqual(parse(bumpPins(text)));
        } else expect(written.get(f), f).toBe(text);
      }
      expect([...written.keys()].some((f) => f.startsWith('workers/'))).toBe(true);
      expect(written.has('factory.lock')).toBe(legacyTree.has('factory.lock'));
      for (const f of ['policies/local.yaml', 'models.yaml']) expect(written.has(f)).toBe(false);
      const hostText = readFileSync(p.hostPath, 'utf8');
      expect(statSync(p.hostPath).mode & 0o777).toBe(0o600);
      expect(parse(hostText)).toEqual(parse(readFileSync(join(CORPUS_DIR, name, 'expected-host.yaml'), 'utf8')));
      expect(readFileSync(p.servicePath, 'utf8')).toBe(p.serviceText);
      const report = readFileSync(join(control, 'migrate-report.md'), 'utf8');
      expect(report).toContain('equal on both sides');
      // The legacy tree is kept, whole, in a backup folder beside the new one, and the output says where.
      const [backup] = backups();
      expect(backups()).toHaveLength(1);
      expect(tree(join(control, backup as string))).toEqual(legacyTree);
      expect(out.join('\n')).toContain(`The legacy .factory/ is kept in ${join(control, backup as string)}`);
      expect(out.join('\n')).toContain(`${p.hostPath} written`);
      // Not a git checkout: allowed, with a warning.
      expect(err.join('\n')).toContain('is not a git checkout');

      // Idempotent: an OFS tree is "already OFS", and nothing changes.
      out.length = 0;
      expect(await migrate(p, '--write')).toBe(0);
      expect(out.join('\n')).toContain('already OFS');
      expect(tree(join(control, '.factory'))).toEqual(written);
      expect(readFileSync(p.hostPath, 'utf8')).toBe(hostText);

      // A restart between --write and the merge: the applied format is still legacy, so start reads
      // service.yaml, kept byte for byte, with every legacy value (cap, live steps, schedules, hooks).
      const before = await loadServiceConfig(p.servicePath, home);
      const start = await loadStart(p.servicePath, async () => 'legacy', home);
      expect(start.format).toBe('legacy');
      expect(start.config).toEqual(before);
    },
    120_000,
  );
});

describe('ofs-migrate: the parity-failure report through a seam', () => {
  it('a merged config that differs in one value is refused with its path, and nothing but the report is written', async () => {
    const p = await place('local-default');
    const legacyTree = tree(join(control, '.factory'));
    const d = deps();
    const real = await d.loadServiceConfigApi?.();
    if (!real) throw new Error('no service config api');
    const skewed: CliDeps = {
      ...d,
      loadServiceConfigApi: async () => ({
        ...real,
        startConfigOf: (l, f, h, hm) => ({ ...(real.startConfigOf(l, f, h, hm) as object), dailyRunCap: 999 }),
      }),
    };
    expect(
      await main(['migrate', '--control-repo', p.controlRepo, '--host', p.hostPath, '--write'], skewed),
      printed(),
    ).toBe(1);
    expect(out).toEqual(['parity: service.dailyRunCap differs']);
    expect(tree(join(control, '.factory'))).toEqual(legacyTree);
    expect(tree(cfg).has('host.yaml')).toBe(false);
    const report = readFileSync(join(control, 'migrate-report.md'), 'utf8');
    expect(report).toContain('- `service.dailyRunCap`');
    expect(report).not.toMatch(/999|500/);
    // Nothing was replaced or written, so the report lists no tree (WP6c review item 7).
    expect(report).not.toContain('## Legacy files replaced');
    expect(report).not.toContain('## OFS tree');
    expect(backups()).toEqual([]);
  }, 120_000);
});

describe('ofs-migrate: host.yaml is never overwritten or trusted loose (WP6c review items 1 and 2)', () => {
  /** A first --write, then the legacy tree back from its backup, so --write runs again over the same host.yaml. */
  async function writtenOnce(): Promise<{ p: Placed; hostText: string }> {
    const p = await place('local-default');
    expect(await migrate(p, '--write'), printed()).toBe(0);
    const hostText = readFileSync(p.hostPath, 'utf8');
    await rm(join(control, '.factory'), { recursive: true });
    await rename(join(control, backups()[0] as string), join(control, '.factory'));
    await rm(join(control, 'migrate-report.md'));
    out.length = 0;
    err.length = 0;
    return { p, hostText };
  }
  const legacyStill = () =>
    expect(readFileSync(join(control, '.factory', 'factory.yaml'), 'utf8')).not.toMatch(/^x-asf:/m);

  it('an identical host.yaml at 0600 is left as it is, and the output says unchanged', async () => {
    const { p, hostText } = await writtenOnce();
    expect(await migrate(p, '--write'), printed()).toBe(0);
    expect(out.join('\n')).toContain(`${p.hostPath} unchanged`);
    expect(readFileSync(p.hostPath, 'utf8')).toBe(hostText);
  }, 120_000);

  it('an identical host.yaml with loose permissions is refused with the chmod to run; plan warns', async () => {
    const { p } = await writtenOnce();
    await chmod(p.hostPath, 0o644);
    expect(await migrate(p), printed()).toBe(0);
    expect(err.join('\n')).toContain(
      `warning: --write would refuse: ${p.hostPath} has mode 644, not 600; run \`chmod 600 ${p.hostPath}\``,
    );
    err.length = 0;
    expect(await migrate(p, '--write')).toBe(1);
    expect(err.join('\n')).toContain(`run \`chmod 600 ${p.hostPath}\` and run migrate again; nothing written`);
    expect(statSync(p.hostPath).mode & 0o777).toBe(0o644);
    legacyStill();
  }, 120_000);

  it('a host.yaml that is a link, even to the same text, is refused and left alone', async () => {
    const { p, hostText } = await writtenOnce();
    const target = join(cfg, 'elsewhere.yaml');
    await writeFile(target, hostText, { mode: 0o600 });
    await rm(p.hostPath);
    await symlink(target, p.hostPath);
    expect(await migrate(p, '--write')).toBe(1);
    expect(err.join('\n')).toContain(`${p.hostPath} is not a regular file`);
    expect(readFileSync(target, 'utf8')).toBe(hostText);
    legacyStill();
  }, 120_000);

  it('a host.yaml with other content is refused; plan warns', async () => {
    const { p } = await writtenOnce();
    await writeFile(p.hostPath, 'other: 1\n', { mode: 0o600 });
    expect(await migrate(p), printed()).toBe(0);
    expect(err.join('\n')).toContain(`warning: --write would refuse: ${p.hostPath} exists with other content`);
    err.length = 0;
    expect(await migrate(p, '--write')).toBe(1);
    expect(readFileSync(p.hostPath, 'utf8')).toBe('other: 1\n');
    legacyStill();
  }, 120_000);

  it.skipIf(process.getuid?.() === 0)(
    'an unreadable host.yaml is refused, never treated as absent and overwritten',
    async () => {
      const p = await place('local-default');
      await writeFile(p.hostPath, 'mine: 1\n', { mode: 0o600 });
      await chmod(p.hostPath, 0o000);
      try {
        expect(await migrate(p, '--write')).toBe(1);
        expect(err.join('\n')).toContain(`${p.hostPath} cannot be read (EACCES)`);
      } finally {
        await chmod(p.hostPath, 0o600);
      }
      expect(readFileSync(p.hostPath, 'utf8')).toBe('mine: 1\n');
      legacyStill();
      expect(backups()).toEqual([]);
    },
    120_000,
  );
});

describe('ofs-migrate: --write keeps the legacy tree and refuses uncommitted changes (WP6c review item 5)', () => {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', control, ...args], {
      env: { PATH: process.env.PATH ?? '', HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      encoding: 'utf8',
    });
  async function committed(): Promise<Placed> {
    const p = await place('local-default');
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.factory');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'legacy');
    return p;
  }

  it('an uncommitted change in .factory/ refuses --write; nothing is written', async () => {
    const p = await committed();
    const fy = join(control, '.factory', 'factory.yaml');
    await writeFile(fy, `${readFileSync(fy, 'utf8')}# edited\n`);
    const legacyTree = tree(join(control, '.factory'));
    expect(await migrate(p, '--write')).toBe(1);
    expect(err.join('\n')).toContain('.factory/ has 1 uncommitted change; commit or stash them and run migrate again');
    expect(tree(join(control, '.factory'))).toEqual(legacyTree);
    expect(tree(cfg).has('host.yaml')).toBe(false);
    expect(backups()).toEqual([]);
  }, 120_000);

  it('an untracked file in .factory/ refuses --write too', async () => {
    const p = await committed();
    await cp(join(control, '.factory', 'skills', 'style'), join(control, '.factory', 'skills', 'style-copy'), {
      recursive: true,
    });
    expect(await migrate(p, '--write')).toBe(1);
    expect(err.join('\n')).toContain('uncommitted change');
  }, 120_000);

  it('a clean checkout writes, with no warning, and keeps the legacy tree in the backup folder', async () => {
    const p = await committed();
    const legacyTree = tree(join(control, '.factory'));
    expect(await migrate(p, '--write'), printed()).toBe(0);
    expect(err.join('\n')).not.toContain('is not a git checkout');
    expect(tree(join(control, backups()[0] as string))).toEqual(legacyTree);
  }, 120_000);
});

describe('ofs-migrate: an unexpected error is masked and redacted (WP6c review item 7)', () => {
  it('a token in an unexpected error message is never printed', async () => {
    const p = await place('local-default');
    const token = `ghp_${'Xy5'.repeat(12)}`;
    const broken: CliDeps = {
      ...deps(),
      loadServiceConfigApi: async () => {
        throw new Error(`boom near ${token}`);
      },
    };
    expect(await main(['migrate', '--control-repo', p.controlRepo, '--host', p.hostPath], broken)).not.toBe(0);
    expect(err.join('\n')).toContain('factory: unexpected error: boom near');
    expect(printed()).not.toContain(token);
  }, 60_000);
});

describe('ofs-migrate: S19 (a planted secret is refused, and its value is never printed or written)', () => {
  // Built at run time, so no secret-shaped literal is in the repo.
  const TOKEN = `ghp_${'Zq7'.repeat(12)}`;
  const URL_TOKEN = `https://pages.example/${'a1B2c3D4e5'}.${'F6g7H8i9J0k1'}`;

  /** Every file under the test's folders that holds `needle`, but the planted source. */
  function leaks(needle: string, planted: string): string[] {
    const hits: string[] = [];
    for (const root of [control, cfg]) {
      for (const [f, text] of tree(root)) {
        const abs = join(root, f);
        if (abs !== planted && text.includes(needle)) hits.push(abs);
      }
    }
    return hits;
  }

  /** Replaces the first string leaf under `doc[key]` with `value` (or sets the key to it). */
  function plantAt(doc: Record<string, unknown>, key: string, value: string): void {
    const visit = (v: unknown, set: (x: unknown) => void): boolean => {
      if (typeof v === 'string') {
        set(value);
        return true;
      }
      if (Array.isArray(v)) return v.some((x, i) => visit(x, (y) => (v[i] = y)));
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        return Object.keys(o).some((k) => visit(o[k], (y) => (o[k] = y)));
      }
      return false;
    };
    if (!visit(doc[key], (y) => (doc[key] = y))) doc[key] = value;
  }

  const SERVICE_ROWS = [
    'controlRepo',
    'owner',
    'githubApp',
    'identityApp',
    'postgres',
    'vm',
    'ports',
    'dailyRunCap',
    'run',
    'harnessBinaryPath',
    'extraUsageOffConfirmedAt',
    'apiTokenPath',
    'slackApiTokenPath',
    'consoleApiTokenPath',
    'slackTeamApiTokenPath',
    'mirrorRoot',
    'packCacheDir',
    'workerId',
    'sessionPollSeconds',
    'oauth',
    'spikeS3',
    'environment',
  ];
  const DEPLOY_ROWS = [
    'mode',
    'clientWork',
    'sandbox',
    'proxy',
    'seatBox',
    'organisation',
    'modelAccount',
    'meter',
    'openrouter',
    'modelKey',
    'openrouterKey',
    'harness',
    'credentials',
    'dump',
    'pages',
    'tracker',
    'listen',
    'channel',
    'chat',
    'image',
    'hooks',
    'depWatch',
    'accept',
    'schedules',
    'ask',
    'redactor',
  ];

  async function expectRefusedWithoutLeak(p: Placed, planted: string, needle: string, why: RegExp): Promise<void> {
    for (const flags of [[], ['--write']]) {
      out.length = 0;
      err.length = 0;
      expect(await migrate(p, ...flags), printed()).toBe(1);
      expect(err.join('\n')).toMatch(why);
      expect(printed()).not.toContain(needle);
      expect(leaks(needle, planted)).toEqual([]);
      expect(tree(cfg).has('host.yaml')).toBe(false);
      expect(tree(control).has('migrate-report.md')).toBe(false);
      expect(err.join('\n')).not.toContain('nothing written; nothing written');
    }
  }

  it('the deploy rows are every legacy deploy key (a new key cannot skip S19)', () => {
    expect([...DEPLOY_ROWS].sort()).toEqual([...LEGACY_DEPLOY_KEYS].sort());
  });

  it('a token the line scan cannot see (a YAML escape) is caught in the value moving into code', async () => {
    const p = await place('local-default');
    const models = join(control, '.factory', 'models.yaml');
    // In the file the token is split by an escape; parsed, `\x41` is `A` and the value is a forge token.
    const escaped = `ghp_\\x41${'Zq7'.repeat(12)}`;
    const parsedToken = `ghp_A${'Zq7'.repeat(12)}`;
    await writeFile(models, `provider: anthropic\nplan: seat\ntiers: { tier/standard: "${escaped}" }\n`);
    expect(readFileSync(models, 'utf8')).not.toContain(parsedToken);
    for (const flags of [[], ['--write']]) {
      out.length = 0;
      err.length = 0;
      expect(await migrate(p, ...flags), printed()).toBe(1);
      expect(err.join('\n')).toMatch(/a value moving into code is a secret \(S19\)/);
      expect(out.join('\n')).toContain('.factory/factory.yaml x-asf.models.tiers.tier/standard secret-in-tree');
      expect(printed()).not.toContain(parsedToken);
      expect(leaks(parsedToken, models)).toEqual([]);
      expect(tree(cfg).has('host.yaml')).toBe(false);
    }
  }, 60_000);

  it('an OpenRouter key in models.yaml tiers (a shape only mask knew) is refused (WP6c review item 3)', async () => {
    const p = await place('local-default');
    const models = join(control, '.factory', 'models.yaml');
    const key = `sk-or-v1-${'c3'.repeat(16)}`;
    await writeFile(models, `provider: anthropic\nplan: seat\ntiers: { tier/standard: ${key} }\n`);
    await expectRefusedWithoutLeak(p, models, key, /holds a secret value \(S19\)/);
    expect(out.join('\n')).toContain(
      '.factory/models.yaml:3 secret-in-tree a value matches the secret rule openrouter-key',
    );
  }, 60_000);

  it.each(SERVICE_ROWS.map((k) => [k]))(
    'service.yaml %s',
    async (key) => {
      const p = await place('local-default');
      const doc = parse(p.serviceText) as Record<string, unknown>;
      plantAt(doc, key, TOKEN);
      await writeFile(p.servicePath, stringify(doc), { mode: 0o600 });
      await expectRefusedWithoutLeak(p, p.servicePath, TOKEN, /holds a secret value \(S19\)/);
    },
    60_000,
  );

  it.each(DEPLOY_ROWS.map((k) => [k]))(
    'service.yaml deploy.%s',
    async (key) => {
      const p = await place('local-default');
      const doc = parse(p.serviceText) as { deploy: Record<string, unknown> };
      plantAt(doc.deploy, key, TOKEN);
      await writeFile(p.servicePath, stringify(doc), { mode: 0o600 });
      await expectRefusedWithoutLeak(p, p.servicePath, TOKEN, /holds a secret value \(S19\)/);
    },
    60_000,
  );

  it.each(['factory.yaml', 'policies/local.yaml', 'models.yaml', 'skills/style/SKILL.md'].map((f) => [f]))(
    'the legacy tree: %s',
    async (file) => {
      const p = await place('local-default');
      const abs = join(control, '.factory', file);
      const text = await readFile(abs, 'utf8');
      await writeFile(abs, file.endsWith('.md') ? `${text}\nKey: ${TOKEN}\n` : `${text}\n# ${TOKEN}\n`);
      await expectRefusedWithoutLeak(p, abs, TOKEN, /holds a secret value \(S19\)/);
    },
    60_000,
  );

  it('a URL moving into code whose path is a token split by a dot (§7.3, #199 Q16)', async () => {
    const p = await place('local-default');
    const doc = parse(p.serviceText) as { deploy: Record<string, unknown> };
    doc.deploy.pages = {
      ours: { url: URL_TOKEN },
      client: { url: 'https://alerts.example/asf', file: '/home/fake/k' },
    };
    await writeFile(p.servicePath, stringify(doc), { mode: 0o600 });
    for (const flags of [[], ['--write']]) {
      out.length = 0;
      err.length = 0;
      expect(await migrate(p, ...flags), printed()).toBe(1);
      expect(printed(), printed()).toContain('x-asf.deployment.pages.ours.url url-secret');
      expect(err.join('\n')).toMatch(/a URL moving into code may carry a secret \(S19, §7.3\)/);
      expect(printed()).not.toContain('a1B2c3D4e5');
      expect(leaks('a1B2c3D4e5', p.servicePath)).toEqual([]);
    }
  }, 60_000);
});

describe('ofs-migrate: a restart between migrate --write and the merge keeps every legacy value', () => {
  it('schedules and the run cap (a written migration); hooks (a refused one): start runs on service.yaml as before', async () => {
    // security-scan with its schedule lanes and no alert lanes: a tree this release migrates.
    const p = await place('security-scan');
    const fy = join(control, '.factory', 'factory.yaml');
    const f = parse(await readFile(fy, 'utf8')) as { spec: { lanes: Record<string, unknown> } };
    for (const l of ['logs-none', 'logs-one', 'scripts-two']) delete f.spec.lanes[l];
    await writeFile(fy, stringify(f));
    const svc = parse(p.serviceText) as Record<string, unknown> & { deploy: Record<string, unknown> };
    delete svc.deploy.hooks;
    delete svc.deploy.credentials;
    svc.dailyRunCap = 7;
    const text = stringify(svc);
    await writeFile(p.servicePath, text, { mode: 0o600 });
    const before = await loadServiceConfig(p.servicePath, home);
    expect(before.deploy?.schedules).toEqual({ 'nightly-deps': '0 3 * * *' });
    expect(before.dailyRunCap).toBe(7);
    expect(await migrate(p, '--write'), printed()).toBe(0);
    expect(tree(join(control, '.factory')).has('automations/nightly-deps/automation.md')).toBe(true);
    expect(readFileSync(p.servicePath, 'utf8')).toBe(text);
    const start = await loadStart(p.servicePath, async () => 'legacy', home);
    expect(start.format).toBe('legacy');
    expect(start.config).toEqual(before);

    // The hooks entry is refused (WP6b's merge cannot start with webhooks yet): service.yaml is
    // untouched, and a restart keeps its hook sources.
    await rm(control, { recursive: true, force: true });
    await rm(cfg, { recursive: true, force: true });
    control = await mkdtemp(join(tmpdir(), 'asf-ofs-migrate-control-'));
    cfg = await mkdtemp(join(tmpdir(), 'asf-ofs-migrate-cfg-'));
    const q = await place('security-scan');
    const hooksBefore = await loadServiceConfig(q.servicePath, home);
    expect(await migrate(q, '--write')).toBe(1);
    expect(readFileSync(q.servicePath, 'utf8')).toBe(q.serviceText);
    const again = await loadStart(q.servicePath, async () => 'legacy', home);
    expect(again.config).toEqual(hooksBefore);
    expect(again.config.deploy?.hooks?.sources.map((s) => s.name)).toEqual([
      'alerts-a',
      'alerts-b',
      'alerts-c',
      'gh-events',
    ]);
  }, 120_000);
});

describe('ofs-migrate: a refusal the owner can fix says how (WP6c review item 6)', () => {
  it('a schedule lane named ask collides with the Ask automation: rename the lane', async () => {
    const p = await place('security-scan');
    const fy = join(control, '.factory', 'factory.yaml');
    const f = parse(await readFile(fy, 'utf8')) as { spec: { lanes: Record<string, unknown> } };
    for (const l of ['logs-none', 'logs-one', 'scripts-two']) delete f.spec.lanes[l];
    f.spec.lanes.ask = f.spec.lanes['weekly-audit'];
    delete f.spec.lanes['weekly-audit'];
    await writeFile(fy, stringify(f));
    const svc = parse(p.serviceText) as { deploy: Record<string, unknown> };
    delete svc.deploy.hooks;
    delete svc.deploy.credentials;
    await writeFile(p.servicePath, stringify(svc), { mode: 0o600 });
    expect(await migrate(p)).toBe(1);
    expect(out.join('\n')).toContain('factory.yaml:spec.lanes.ask');
    expect(err.join('\n')).toContain(
      'rename the lane `ask` in .factory/factory.yaml spec.lanes (and its schedule, if any), commit, and run migrate again',
    );
  }, 120_000);
});

describe('ofs-migrate: scan precision (WP6c follow-up)', () => {
  const skill = () => join(control, '.factory', 'skills', 'style', 'SKILL.md');
  const addToSkill = async (text: string) => writeFile(skill(), `${readFileSync(skill(), 'utf8')}\n${text}\n`);
  const tpl = (name: string) => `$${'{'}${name}}`;

  it('a password in a host-only URL (postgres.url) is not an S19 refusal, and is never printed', async () => {
    const p = await place('local-default');
    const pw = `Pg${'q8'.repeat(8)}`;
    await writeFile(
      p.servicePath,
      p.serviceText.replace(/postgres: \{ url: .* \}/, `postgres: { url: "postgres://asf:${pw}@127.0.0.1/asf_work" }`),
      { mode: 0o600 },
    );
    expect(await migrate(p, '--write')).toBe(1);
    // The service itself refuses a password in the postgres URL; S19 does not claim it.
    expect(err.join('\n')).not.toMatch(/secret value \(S19\)/);
    expect(err.join('\n')).toMatch(/does not load/);
    expect(printed()).not.toContain(pw);
  }, 60_000);

  it('a URL password in a legacy source is still refused', async () => {
    const p = await place('local-default');
    await addToSkill(`Reach it at postgres://asf:${'Zz9'.repeat(5)}@db.prod.internal/asf`);
    expect(await migrate(p)).toBe(1);
    expect(out.join('\n')).toContain('.factory/skills/style/SKILL.md');
    expect(out.join('\n')).toContain('url-password');
  }, 60_000);

  it('a header with a value in a legacy source is refused; a templated one migrates', async () => {
    const p = await place('local-default');
    const original = readFileSync(skill(), 'utf8');
    await addToSkill(`Send Authorization: Bearer ${'ab12'.repeat(4)}`);
    expect(await migrate(p)).toBe(1);
    expect(out.join('\n')).toContain('authorization-header');
    expect(printed()).not.toContain('ab12ab12ab12ab12');
    await writeFile(skill(), `${original}\nSend Authorization: Bearer ${tpl('TOKEN')}\n`);
    out.length = 0;
    err.length = 0;
    expect(await migrate(p), printed()).toBe(0);
  }, 60_000);

  it('clear placeholders (a filler key, a stand-in password on localhost, a certificate) do not refuse', async () => {
    const p = await place('local-default');
    await addToSkill(
      [
        `Set ANTHROPIC_API_KEY=sk-ant-${'x'.repeat(8)} in your shell.`,
        'Local database: postgres://user:password@localhost:5432/app',
        `${'-----BEGIN'} CERTIFICATE-----`,
      ].join('\n'),
    );
    expect(await migrate(p), printed()).toBe(0);
  }, 60_000);

  it('a vendored pack file is scanned with the header rules: a value refuses, a template does not', async () => {
    const pinTo = async (name: string) => {
      const fy = join(control, '.factory', 'factory.yaml');
      await writeFile(
        fy,
        (await readFile(fy, 'utf8')).replace(
          'https://github.com/asf-packs/core,',
          `https://github.com/asf-packs/${name},`,
        ),
      );
    };
    const p = await place('autonomy');
    await pinTo('core-header');
    expect(await migrate(p, '--write')).toBe(1);
    expect(err.join('\n')).toMatch(/a vendored file holds a secret value \(S19\)/);
    expect(out.join('\n')).toContain('.factory/workers/foreman/worker.md secret-in-tree');
    expect(printed()).not.toContain('ab12ab12ab12ab12');

    await rm(control, { recursive: true, force: true });
    await rm(cfg, { recursive: true, force: true });
    control = await mkdtemp(join(tmpdir(), 'asf-ofs-migrate-control-'));
    cfg = await mkdtemp(join(tmpdir(), 'asf-ofs-migrate-cfg-'));
    out.length = 0;
    err.length = 0;
    const q = await place('autonomy');
    await pinTo('core-template');
    expect(await migrate(q, '--write'), printed()).toBe(0);
    expect(readFileSync(join(control, '.factory', 'workers', 'foreman', 'worker.md'), 'utf8')).toContain(
      `Authorization: Bearer ${tpl('TOKEN')}`,
    );
  }, 120_000);

  // Review of #209: a template with a default, or a template inside a longer value, is a value.
  it.each([
    [
      'a header template with a default',
      () => `Authorization: Bearer ${tpl('TOKEN:-q9Zk3mXw7Lp2Vt8Rb4Ns6Yc1')}`,
      'q9Zk3mXw7Lp2Vt8Rb4Ns6Yc1',
    ],
    ['a password with a dollar inside', () => 'redis://:my$ecret99@cache.internal:6379', 'my$ecret99'],
    [
      'a password template with a default',
      () => `postgres://asf:${tpl('PGPASSWORD:-hunter2pw99')}@db.internal/asf`,
      'hunter2pw99',
    ],
  ])(
    '%s in a skill body refuses --write, and the value is not written',
    async (_n, line, value) => {
      const p = await place('local-default');
      const legacyTree = tree(join(control, '.factory'));
      await addToSkill(line());
      expect(await migrate(p, '--write')).toBe(1);
      expect(err.join('\n')).toMatch(/holds a secret value \(S19\)/);
      expect(printed()).not.toContain(value);
      expect(tree(cfg).has('host.yaml')).toBe(false);
      expect(backups()).toEqual([]);
      expect([...tree(join(control, '.factory')).keys()]).toEqual([...legacyTree.keys()]);
    },
    60_000,
  );

  it('a re-run after a --write stopped mid-swap points at the newest legacy backup', async () => {
    const p = await place('local-default');
    await mkdir(join(control, '.factory-legacy-2026-01-01T00-00-00-000Z'));
    const newest = join(control, '.factory-legacy-2026-12-15T10-00-00-000Z');
    await rename(join(control, '.factory'), newest);
    expect(await migrate(p, '--write')).toBe(1);
    expect(err.join('\n')).toContain(
      `a migrate --write was stopped before it finished, and the legacy tree is in ${newest}. Move it back (mv ${newest} ${join(control, '.factory')})`,
    );
  }, 60_000);

  it('a skill with an extra file says what to do', async () => {
    const p = await place('local-default');
    await writeFile(join(control, '.factory', 'skills', 'style', 'extra.md'), 'notes\n');
    expect(await migrate(p)).toBe(1);
    expect(err.join('\n')).toContain(
      'move .factory/skills/style/extra.md out of .factory/ (a local skill keeps only skills/style/SKILL.md in the OFS tree; fold what it needs into SKILL.md), commit, and run migrate again',
    );
  }, 60_000);
});

// ---- §14.4 `ofs-migrate`: legacy → OFS → merge → apply → restart → a request end to end ----

describe.skipIf(!hasDatabase)('ofs-migrate: a running legacy install moves to OFS and serves a request', () => {
  let w: World | null = null;
  afterEach(async () => {
    await w?.close();
    w = null;
  });
  afterAll(dropTemplates);

  it('migrate --write, the owner merges, the service applies the OFS tree, restarts on host.yaml and runs a request to a PR', async () => {
    w = await World.create('ofs_migrate', { local: true, route: 'seat' });
    const world = w;
    // The R1 pack release, in the world's own forge (the legacy pins point at the pre-R1 tag).
    const r1: Repo = { owner: 'asf-packs', name: 'core-r1' };
    await world.forge.addPackRepo(r1, ofsPackFiles('core'), TAG);
    const r1Url = `https://github.com/${r1.owner}/${r1.name}`;
    const worldDeps = (): CliDeps => {
      const d = deps();
      return {
        ...d,
        git: makeGit({
          PATH: process.env.PATH ?? '',
          HOME: home,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_COUNT: '1',
          GIT_CONFIG_KEY_0: `url.file://${world.forge.originDir(r1)}.insteadOf`,
          GIT_CONFIG_VALUE_0: r1Url,
        }),
      };
    };
    const cli = (...argv: string[]) => main(argv, worldDeps());

    // The owner's checkout of the control repo.
    const files = await world.forge.readProtected(world.repo, [
      '.factory/factory.yaml',
      '.factory/policies/local.yaml',
      '.factory/models.yaml',
      '.factory/factory.lock',
    ]);
    for (const [p, b] of files.files) {
      if (!b) continue;
      await mkdir(join(control, p, '..'), { recursive: true });
      await writeFile(join(control, p), b);
    }
    // §11.1's precondition: the legacy pins bumped to the R1 tag with the legacy install.
    const fy = join(control, '.factory', 'factory.yaml');
    await writeFile(
      fy,
      (await readFile(fy, 'utf8')).replace(
        /git: https:\/\/github\.com\/asf-packs\/core, ref: v0\.1\.0/,
        `git: ${r1Url}, ref: ${TAG}`,
      ),
    );
    expect(await cli('install', '--update'), printed()).toBe(0);

    // The install's service.yaml, as the world started it (local mode, the owner's tracker).
    const servicePath = join(cfg, 'service.yaml');
    const hostPath = join(cfg, 'host.yaml');
    const serviceRaw = {
      controlRepo: world.repo,
      owner: { ...OWNER },
      githubApp: { appId: 1, clientId: 'Iv1.e2e', privateKeyPath: '/nonexistent/app.pem' },
      identityApp: { clientId: 'Iv23li.e2e.identity' },
      postgres: { url: world.db.url },
      vm: { sshTarget: 'asf-ctl@vm', sshKeyPath: '/nonexistent/key' },
      ports: { api: 7471, mcp: 0 },
      harnessBinaryPath: `/opt/asf/harness/${PIN}/claude`,
      extraUsageOffConfirmedAt: '2026-11-30',
      apiTokenPath: join(world.home, LOCAL_FILES.apiToken),
      slackApiTokenPath: join(world.home, LOCAL_FILES.slackApiToken),
      slackTeamApiTokenPath: join(world.home, LOCAL_FILES.slackTeamApiToken),
      workerId: 'asf-e2e',
      deploy: await world.deploy(),
    };
    const serviceText = stringify(serviceRaw);
    await writeFile(servicePath, serviceText, { mode: 0o600 });
    const legacyConfig = await loadServiceConfig(servicePath, home);

    // migrate --write: the tree, host.yaml and the report; service.yaml kept.
    const controlRepo = `${world.repo.owner}/${world.repo.name}`;
    expect(await cli('migrate', '--control-repo', controlRepo, '--host', hostPath, '--write'), printed()).toBe(0);
    expect(readFileSync(servicePath, 'utf8')).toBe(serviceText);
    const migrated = tree(join(control, '.factory'));
    expect(migrated.has('factory.lock')).toBe(true);

    // plan-ofs WP7b: on the legacy tree the `operations` route answers as an unbound one (same status and body).
    const raw = async (path: string) => {
      const r = await fetch(`${world.svc.apiUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${API_TOKEN}`, 'x-asf-door': 'cli' },
        body: '{}',
      });
      return { status: r.status, text: await r.text() };
    };
    const unbound = await raw('/v1/no-such-action');
    expect(unbound.status).toBe(404);
    expect(await raw('/v1/operations')).toEqual(unbound);

    // A restart before the merge still runs the legacy tree on service.yaml.
    expect(await world.store.getFactoryFormat()).toMatchObject({ format: 'legacy' });
    expect((await loadStart(servicePath, readFactoryFormat, home, readAppliedSettings)).config).toEqual(legacyConfig);

    // The owner merges the migration PR: the new .factory/, the legacy files gone.
    const head = await world.forge.pushAs(world.repo, 'main', {
      authorId: OWNER.id,
      files: Object.fromEntries([...migrated].map(([p, t]) => [`.factory/${p}`, t])),
      deletes: ['.factory/policies/local.yaml', '.factory/models.yaml'],
      message: 'factory migrate',
    });
    // The service (restarted with host.yaml beside its service.yaml, as main passes it) applies it.
    const factoryOf = () => world.svc.ctx.factory as unknown as { format(): string; restartNeeded(): string[] };
    const host = async () => HostConfigSchema.parse(parse(readFileSync(hostPath, 'utf8')));
    await world.svc.stop();
    await world.start({ freshPorts: true, options: { host } });
    const applied = await world.svc.ctx.factory.refresh();
    expect(applied, JSON.stringify(applied.problems)).toMatchObject({ applied: true, commit: head, problems: [] });
    expect(factoryOf().format()).toBe('ofs');
    expect(factoryOf().restartNeeded()).toEqual(['host.yaml']);
    // plan-ofs WP7b: the first OFS apply of this running process serves `operations` with no restart;
    // it says the service still runs on service.yaml (restart-needed), and nothing is stopped.
    const ops = await world.client.operations?.({});
    expect(ops?.restartNeeded).toEqual(['host.yaml']);
    expect(ops?.appliedCommit).toBe(head);
    expect(ops?.scopes).toEqual([expect.objectContaining({ scope: { kind: 'factory' }, paused: false })]);

    // Restart: start reads format ofs and merges host.yaml with the applied settings; the parsed
    // config is the legacy one (P1), and the restarted service has nothing waiting.
    const start = await loadStart(servicePath, readFactoryFormat, home, readAppliedSettings);
    expect(start.format).toBe('ofs');
    expect(normaliseForParity(start.config)).toEqual(normaliseForParity(legacyConfig));
    await world.svc.stop();
    await world.start({
      freshPorts: true,
      options: { host, startedWith: { format: start.format, settings: start.applied ?? null } },
    });
    expect((await world.svc.ctx.factory.refresh()).applied).toBe(true);
    expect(factoryOf().restartNeeded()).toEqual([]);
    // plan-ofs WP7b: an OFS start serves `operations` from the start; nothing waits for a restart.
    expect((await world.client.operations?.({}))?.restartNeeded).toEqual([]);

    // A request end to end on the OFS tree: triage, the owner's accept, build, the PR, merge.
    const { key } = await world.accepted();
    await world.tick();
    expect(world.sandbox.of('build-or-fix')).toHaveLength(1);
    const pr = await world.pr(key);
    expect(pr.files).toEqual([FAKE_CLAUDE_EDIT_FILE]);
    await world.mergeOnApproval(key);
    expect((await world.item(key)).item.state).toBe('merged');
    // It ran on the applied OFS tree, at the merged commit.
    expect(factoryOf().format()).toBe('ofs');
    expect(world.svc.ctx.factory.current()?.commit).toBe(head);
  }, 300_000);
});
