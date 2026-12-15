// plan-ofs WP6c (§11.1, §10 S19, §14.4 `ofs-migrate`): `factory migrate` through the CLI, with the
// person's own git, over the parity corpus (`packages/factory/test/corpus/<name>/`). Every pack is
// published to the FakeForge as the R1 tag ships it (`ofsPackFiles`), and the CLI's git reaches the
// pack repos through per-URL `insteadOf` rewrites: nothing touches the network. migrate never talks
// to a service; every file it reads or writes is in this test's temp folders.
//
// §11.1's precondition is played first: the legacy pins are bumped to the R1 tag (and a legacy lock is
// rewritten by the legacy `factory install --update`), so migration changes no pack version.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { chmod, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repo } from '@asf/api';
import { type CliDeps, main, makeGit, realDeps } from '@asf/cli';
import { FakeForge } from '@asf/seams/fakes';
import { loadServiceConfig, loadStart } from '@asf/service';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CORPUS_DIR, corpusNames, readDir } from './support/ofs-parity.js';
import { type OfsPackAlias, ofsPackFiles } from './support/pack.js';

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
  // Parity: the legacy service.yaml has no deploy block, and the merge writes {sandbox: null, proxy: null}.
  'v01-fixture': /differs from the legacy one in 1 place/,
};

describe('ofs-migrate: every corpus entry (plan, write, idempotence)', () => {
  it('every corpus entry has an expected outcome', () => {
    expect(Object.keys(OUTCOME).sort()).toEqual(corpusNames());
  });

  it.each(corpusNames())('%s', async (name) => {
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
      out.length = 0;
      err.length = 0;
      // --write refuses the same way; a parity failure writes only the report, never the tree.
      expect(await migrate(p, '--write')).toBe(1);
      expect(tree(join(control, '.factory'))).toEqual(legacyTree);
      expect(tree(cfg).has('host.yaml')).toBe(false);
      expect(tree(control).has('migrate-report.md')).toBe(name === 'v01-fixture');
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
  }, 120_000);
});
