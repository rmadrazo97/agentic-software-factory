// plan-ofs WP8a (§13, §5): the owner's app repo of `repo.ts`, written as an OFS tree (profile 1).
// The tree starts as what `factory init --no-lock` writes from setup's answers (the CLI, with the
// person's own git, against pack repos the FakeForge serves from the real `packs/*` output, as
// `ofs-install.test.ts` does), and each `FactoryOptions` field is then set at its OFS home (§5.1,
// §5.2, §5.5, §5.6): the old options map 1:1 onto `x-asf` fields. `ofs-generators.test.ts` proves
// it: for every option, the effective configuration of this tree deep-equals the legacy reader's of
// `appFiles(o)`.
//
// The legacy generators in `repo.ts` stay the default: the service reads no OFS tree before WP6b, so
// `World` and every scenario that drives the service keep the legacy files until then.
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EffectiveConfig, Repo } from '@asf/api';
import { type CliDeps, main, makeGit, realDeps } from '@asf/cli';
import {
  type BlueprintFragment,
  checkBlueprint,
  checkLayout,
  checkProfile,
  checkXAsf,
  effectiveFromOfs,
  type FactoryDiagnostic,
  type XAsfSchemaFile,
} from '@asf/factory';
import { type Diagnostic, loadOfsTree, memoryTreeFs, parseMarkdownResource, parseYamlResource } from '@asf/ofs';
import { FakeForge } from '@asf/seams/fakes';
import { isMap, parse, parseDocument, stringify } from 'yaml';
import { type OfsPackAlias, ofsPackFiles } from './pack.js';
import {
  APP,
  CLAUDE_SETTINGS,
  DENIED,
  E2E_PRICE,
  E2E_ROUTE,
  type FactoryOptions,
  GOOD_WORKFLOW,
  MODEL_ID,
  OPENROUTER_MODEL,
  OWNER,
  PIN,
  REPO,
} from './repo.js';

/** The official pack URLs. */
const OFFICIAL = (alias: OfsPackAlias) => `https://github.com/asf-packs/${alias}`;
/**
 * The tag the packs' OFS output ships as: install refuses a pack whose `pack.ofs.yaml` version is not
 * its tag (§8.2), so this is not the legacy generator's `v0.1.0`. A lock-less tree resolves no pack,
 * so the ref is in no effective configuration.
 */
export const PACK_REF = 'v0.9.0';
const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

/** §5.9: the binding name a key route's harness auth names, by provider. */
const KEY_SECRET = { anthropic: 'ANTHROPIC_API_KEY', openrouter: 'OPENROUTER_API_KEY' } as const;
/** §5.1: a scan lane with no cron configured never fires (`enabled: false`). */
const NEVER = '0 0 1 1 *';

/**
 * The `FactoryOptions` fields with no 1:1 OFS home. Each throws in `ofsAppFiles`:
 * - `lock`: v1 lock text; an OFS tree's lock is v2, written by `factory install` (§8.3).
 * - `packPolicies`: pack policies are abolished (§8.5).
 * - `mapApps`, `mapPolicyApps`, `mapAreas`: raw legacy YAML flow text, not typed values.
 */
export const OFS_UNMAPPED = ['lock', 'packPolicies', 'mapApps', 'mapPolicyApps', 'mapAreas'] as const;

type Obj = Record<string, unknown>;

/**
 * Every `FactoryOptions` key and whether `applyOptions` maps it. `satisfies` makes a new field a
 * compile error here until it is mapped or listed as unmapped; `appFiles` refuses any other key.
 */
const OPTION_KEYS = {
  timeoutMinutes: true,
  maxOpenPRs: true,
  foreignApp: true,
  lock: false,
  packPolicies: false,
  packUrl: true,
  require: true,
  autoMerge: true,
  raiseTools: true,
  sandbox: true,
  sandboxCeilings: true,
  route: true,
  maxTurns: true,
  maxBudgetUsd: true,
  ceilingBudgetUsd: true,
  monthlyBudgetUsd: true,
  price: true,
  levels: true,
  appTriggers: true,
  reviews: true,
  contextAutoMerge: true,
  nextRunner: true,
  noApps: true,
  securityPack: true,
  scanLanes: true,
  chatHistory: true,
  mapApps: false,
  mapPolicyApps: false,
  mapAreas: false,
  newProductPack: true,
} as const satisfies Record<keyof FactoryOptions, boolean>;

/** Setup's answers for `factory init` (`InitAnswersSchema`) that `o` decides. */
export function initAnswers(o: FactoryOptions = {}): Obj {
  const route = o.route ?? E2E_ROUTE;
  return {
    name: 'owner',
    controlRepo: `${REPO.owner}/${REPO.name}`,
    app: APP,
    harnessVersion: PIN,
    modelId: route === 'openrouter' ? OPENROUTER_MODEL : MODEL_ID,
    developmentMaxOpenPRs: o.maxOpenPRs ?? 2,
    sessionMaxOpenPRs: 2,
    ceilingMaxOpenPRs: 3,
    packs: {
      core: { git: OFFICIAL('core'), ref: PACK_REF },
      ...(o.securityPack ? { security: { git: OFFICIAL('security'), ref: PACK_REF } } : {}),
      ...(o.newProductPack ? { 'new-product': { git: OFFICIAL('new-product'), ref: PACK_REF } } : {}),
    },
  };
}

/**
 * Runs `factory init --no-lock` against pack repos a FakeForge serves (the real `packs/*` files and
 * their `build:ofs` output, tagged `PACK_REF`). One per test file; `close()` removes it all.
 */
export class OfsGenerator {
  private readonly cache = new Map<string, Promise<Map<string, string>>>();
  private constructor(
    private readonly forge: FakeForge,
    private readonly home: string,
    private readonly origins: Map<string, string>,
  ) {}

  static async create(): Promise<OfsGenerator> {
    const forge = new FakeForge();
    const home = await mkdtemp(join(tmpdir(), 'asf-ofs-gen-home-'));
    const gen = new OfsGenerator(forge, home, new Map());
    try {
      for (const alias of ['core', 'security', 'new-product'] as const) {
        const repo: Repo = { owner: 'asf-packs', name: alias };
        await forge.addPackRepo(repo, ofsPackFiles(alias), PACK_REF);
        gen.origins.set(OFFICIAL(alias), forge.originDir(repo));
      }
    } catch (e) {
      await gen.close();
      throw e;
    }
    return gen;
  }

  async close(): Promise<void> {
    await this.forge.cleanup();
    await rm(this.home, { recursive: true, force: true });
  }

  /** What `factory init --no-lock` writes for `answers`: `.factory/`-relative path → text. */
  init(answers: Obj): Promise<Map<string, string>> {
    const key = JSON.stringify(answers);
    let p = this.cache.get(key);
    if (!p) {
      p = this.runInit(answers);
      this.cache.set(key, p);
    }
    return p.then((m) => new Map(m));
  }

  private async runInit(answers: Obj): Promise<Map<string, string>> {
    const control = await mkdtemp(join(tmpdir(), 'asf-ofs-gen-control-'));
    try {
      const file = join(control, 'answers.json');
      await writeFile(file, JSON.stringify(answers));
      const out: string[] = [];
      const code = await main(['init', '--from-answers', file, '--no-lock'], this.deps(control, out));
      if (code !== 0) throw new Error(`factory init --no-lock failed (${code}):\n${out.join('\n')}`);
      return await readTree(join(control, '.factory'));
    } finally {
      await rm(control, { recursive: true, force: true });
    }
  }

  private deps(cwd: string, out: string[]): CliDeps {
    const entries = [...this.origins];
    const gitEnv: Record<string, string> = {
      PATH: process.env.PATH ?? '',
      HOME: this.home,
      ...GIT_ENV,
      // Only the local pack origins: no network transport, whatever a URL says.
      GIT_ALLOW_PROTOCOL: 'file',
      GIT_CONFIG_COUNT: String(entries.length),
    };
    entries.forEach(([from, origin], i) => {
      gitEnv[`GIT_CONFIG_KEY_${i}`] = `url.file://${origin}.insteadOf`;
      gitEnv[`GIT_CONFIG_VALUE_${i}`] = from;
    });
    return {
      ...realDeps(),
      io: { out: (t) => out.push(t), err: (t) => out.push(t), prompt: async () => null, isInteractive: () => false },
      env: { PATH: process.env.PATH, HOME: this.home },
      homeDir: this.home,
      cwd,
      git: makeGit(gitEnv),
      openFile: async () => false,
    };
  }

  /**
   * The app repo of `appFiles(o)` with an OFS `.factory/`: `factory init --no-lock`'s tree, with
   * every option of `o` set at its OFS home. Throws on an option in `OFS_UNMAPPED`.
   */
  async appFiles(o: FactoryOptions = {}): Promise<Record<string, string>> {
    const unknown = Object.keys(o).filter((k) => !Object.hasOwn(OPTION_KEYS, k));
    if (unknown.length > 0) throw new Error(`FactoryOptions ${unknown.join(', ')} unknown to the OFS generator`);
    const unmapped = OFS_UNMAPPED.filter((k) => o[k] !== undefined);
    if (unmapped.length > 0) throw new Error(`no OFS home for FactoryOptions ${unmapped.join(', ')} (plan-ofs §16)`);
    const tree = applyOptions(await this.init(initAnswers(o)), o);
    return {
      ...Object.fromEntries([...tree].map(([p, t]) => [`.factory/${p}`, t])),
      CODEOWNERS: `* @${OWNER.login}\n`,
      '.github/workflows/ci.yml': GOOD_WORKFLOW,
      '.claude/settings.json': CLAUDE_SETTINGS,
      'AGENTS.md': '# Agents\n\nRun `npm test` before you finish.\n',
      'README.md': '# my-app\n',
      'src/export.ts': 'export function exportAll(): string {\n  return "csv";\n}\n',
      ...DENIED,
    };
  }
}

async function readTree(base: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (rel: string): Promise<void> => {
    for (const name of (await readdir(join(base, rel))).sort()) {
      const p = rel ? `${rel}/${name}` : name;
      if ((await stat(join(base, p))).isDirectory()) await visit(p);
      else files.set(p, await readFile(join(base, p), 'utf8'));
    }
  };
  await visit('');
  return files;
}

const md = (frontmatter: Obj): string => `---\n${stringify(frontmatter)}---\n`;

/** The entry stage of the blueprint whose worker's `x-asf.agentRef` is `agent` (§5.1 scan lanes). */
function entryStageOf(tree: ReadonlyMap<string, string>, blueprint: Obj, agent: string): string {
  const stages = (blueprint.stages ?? {}) as Record<string, { worker?: string }>;
  for (const [name, s] of Object.entries(stages)) {
    const text = s.worker ? tree.get(`workers/${s.worker}/worker.md`) : undefined;
    const fm = text ? (parse(text.split('---\n')[1] ?? '') as Obj | null) : null;
    if ((fm?.['x-asf'] as Obj | undefined)?.agentRef === agent) return name;
  }
  throw new Error(`no blueprint stage is staffed by ${agent}`);
}

/** `o`'s options at their OFS homes, over init's tree (`.factory/`-relative paths). */
export function applyOptions(tree: Map<string, string>, o: FactoryOptions): Map<string, string> {
  const route = o.route ?? E2E_ROUTE;
  const keyed = route !== 'seat';
  const doc = parseDocument(tree.get('factory.yaml') as string);
  const set = (path: readonly (string | number)[], v: unknown) => doc.setIn(path, doc.createNode(v));

  // Only what an option sets is written: with no option (and the seat route) the tree is init's.
  // ---- §5.1: the runners ----
  if (o.maxTurns !== undefined) set(['workerDefaults', 'x-asf', 'limits', 'maxTurns'], o.maxTurns);
  if (o.timeoutMinutes !== undefined) set(['workerDefaults', 'x-asf', 'limits', 'timeoutMinutes'], o.timeoutMinutes);
  if (keyed) set(['workerDefaults', 'x-asf', 'limits', 'maxBudgetUsd'], o.maxBudgetUsd ?? 6);
  if (o.nextRunner) {
    set(['x-asf', 'nextRunner'], {
      harness: { type: 'claude-code', version: PIN },
      model: 'tier/coding-mid',
      limits: {
        maxTurns: o.maxTurns ?? 60,
        timeoutMinutes: o.timeoutMinutes ?? 45,
        ...(keyed ? { maxBudgetUsd: o.maxBudgetUsd ?? 6 } : {}),
      },
    });
  }
  // §5.6: egress and allowHosts → networkPolicy; isolation → the runner's x-asf.
  if (o.sandbox?.egress !== undefined || o.sandbox?.allowHosts !== undefined) {
    const egress = o.sandbox.egress ?? 'package-mirrors';
    const hosts = o.sandbox.allowHosts;
    set(
      ['networkPolicy'],
      egress === 'open'
        ? null
        : egress === 'none'
          ? hosts
            ? { allowedHosts: hosts }
            : {}
          : { allowedHosts: hosts ?? [], 'x-asf': { packageMirrors: true } },
    );
  }
  if (o.sandbox?.isolation !== undefined) {
    const runner = parse(tree.get('runners/sandbox.yaml') as string) as Obj;
    runner['x-asf'] = { ...((runner['x-asf'] as Obj | undefined) ?? {}), isolation: o.sandbox.isolation };
    tree.set('runners/sandbox.yaml', stringify(runner));
  }

  // ---- §5.5: the model map; the plan is the harness auth (init writes the seat route) ----
  if (keyed) {
    const secret = KEY_SECRET[route === 'openrouter' ? 'openrouter' : 'anthropic'];
    set(['workerDefaults', 'harness', 'auth'], { source: 'secret', secretName: secret });
    set(['secrets'], [secret]);
    if (route === 'openrouter') set(['x-asf', 'models', 'provider'], 'openrouter');
    const model = route === 'openrouter' ? OPENROUTER_MODEL : MODEL_ID;
    const price = o.price === undefined ? E2E_PRICE : o.price;
    const month = o.monthlyBudgetUsd === undefined ? 300 : o.monthlyBudgetUsd;
    if (price) set(['x-asf', 'models', 'prices'], { [model]: price });
    if (month !== null) set(['x-asf', 'models', 'monthlyBudgetUsd'], month);
  }

  // ---- §5.1: the packs ----
  if (o.packUrl !== undefined) set(['x-asf', 'packs', 'core', 'git'], o.packUrl);

  // ---- §5.1 apps + §5.2 app gates ----
  const gate = ['repositories', 0, 'x-asf', 'apps', APP];
  if (o.noApps) doc.deleteIn(['repositories', 0, 'x-asf']);
  else {
    if (o.appTriggers !== undefined) set([...gate, 'triggers'], o.appTriggers);
    if (o.reviews !== undefined) set([...gate, 'reviews'], o.reviews);
  }
  if (o.foreignApp) {
    set(['repositories', 1], {
      owner: o.foreignApp.owner,
      name: o.foreignApp.name,
      'x-asf': { apps: { 'their-app': { triggers: ['request'] } } },
    });
  }

  // ---- §5.2: the governance block ----
  if (o.autoMerge) {
    set(['x-asf', 'policy', 'mergeTiers', 'autoMerge'], {
      paths: o.autoMerge.paths,
      maxLines: o.autoMerge.maxLines,
      require: o.autoMerge.require,
      ...(o.autoMerge.mode ? { mode: o.autoMerge.mode } : {}),
    });
  }
  if (o.require !== undefined) set(['x-asf', 'policy', 'mergeTiers', 'approveMerge', 'require'], o.require);
  const ceilings = ['x-asf', 'policy', 'ceilings'];
  if (keyed) set([...ceilings, 'maxBudgetUsd'], o.ceilingBudgetUsd ?? 10);
  if (o.raiseTools) set([...ceilings, 'tools'], ['raise']);
  for (const [k, v] of Object.entries(o.sandboxCeilings ?? {})) if (v !== undefined) set([...ceilings, k], v);
  if (o.contextAutoMerge !== undefined) set(['x-asf', 'policy', 'context', 'autoMerge'], o.contextAutoMerge);
  if (o.levels) {
    const levels = Object.fromEntries(
      (['ship', 'build', 'propose'] as const).flatMap((k) => (o.levels?.[k] !== undefined ? [[k, o.levels[k]]] : [])),
    );
    set(['x-asf', 'policy', 'levels'], levels);
  }

  // ---- §5.1: spec.chat.history → the slack integration ----
  if (o.chatHistory !== undefined) set(['integrations'], [{ type: 'slack', 'x-asf': { history: o.chatHistory } }]);

  // ---- §5.1: scan lanes → automations (no cron or alert source here: disabled, as today) ----
  const blueprint = (doc.toJS() as Obj).blueprint as Obj;
  for (const [name, lane] of Object.entries(o.scanLanes ?? {})) {
    const trigger =
      lane.trigger === 'schedule'
        ? { provider: 'schedule', event: 'cron_fired', schedule: { name, cron: NEVER } }
        : { provider: 'webhook', event: 'received', filter: { webhooks: [] } };
    tree.set(
      `automations/${name}/automation.md`,
      md({
        enabled: false,
        triggers: [trigger],
        stage: entryStageOf(tree, blueprint, lane.agent),
        'x-asf': { lane: 'scan', maxOpenPRs: 1 },
      }),
    );
  }

  orderTopKeys(doc);
  tree.set('factory.yaml', doc.toString());
  return new Map([...tree].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** factory.yaml's top-level keys in init's order, with the keys set here in their schema place. */
const TOP_ORDER = [
  'schemaVersion',
  'name',
  'codeForges',
  'repositories',
  'secrets',
  'integrations',
  'networkPolicy',
  'workerDefaults',
  'blueprint',
  'x-asf',
];
function orderTopKeys(doc: ReturnType<typeof parseDocument>): void {
  const contents = doc.contents;
  if (!isMap(contents)) return;
  const rank = (k: unknown) => {
    const i = TOP_ORDER.indexOf(String(k));
    return i < 0 ? TOP_ORDER.length : i;
  };
  contents.items.sort(
    (a, b) =>
      rank((a.key as { value?: unknown })?.value ?? a.key) - rank((b.key as { value?: unknown })?.value ?? b.key),
  );
}

// ---- the profile 1 checks that exist on this base (A0–A5), for a lock-less tree ----

export interface OfsValidation {
  /** Every error, formatted `<code> <file> <message>`; empty when the tree is valid. */
  problems: string[];
  config: EffectiveConfig | null;
}

const fmt = (d: Diagnostic | FactoryDiagnostic) => `${d.code} ${d.file} ${d.message}`;

/**
 * Validates an app repo's `.factory/` (paths with the `.factory/` prefix; other files ignored) as a
 * lock-less profile 1 tree: O1–O5 (`strictness: 'asf'`), the x-asf schemas and the profile table of
 * every document (A1, A2), the layout (A3), the blueprint union, then the guardrails and the
 * effective configuration (A4, A5) with no pack resolved (a lock-less tree has no `pack`).
 */
export function validateOfsTree(
  files: Readonly<Record<string, string>>,
  opts: { commit: string; controlRepo: Repo },
): OfsValidation {
  const tree: Record<string, string> = {};
  for (const [p, t] of Object.entries(files)) if (p.startsWith('.factory/')) tree[p.slice('.factory/'.length)] = t;
  const ofs = loadOfsTree(memoryTreeFs(tree), { strictness: 'asf', defaultHarnessType: 'claude-code' });
  const problems = ofs.diagnostics.filter((d) => d.severity === 'error').map(fmt);
  const a: FactoryDiagnostic[] = [];
  const factory = parseYamlResource('factory.yaml', tree['factory.yaml'] ?? '', 'asf', [])?.value;
  a.push(...checkXAsf('factory.x-asf.schema.json', factory?.['x-asf'], 'factory.yaml', 'x-asf'));
  a.push(...checkProfile('factory.schema.json', factory, 'factory.yaml'));
  // A1 for the x-asf blocks inside factory.yaml (an absent block, or `networkPolicy: null`, has none).
  const block = (schema: XAsfSchemaFile, value: unknown, at: string) => {
    if (value !== undefined) a.push(...checkXAsf(schema, value, 'factory.yaml', at));
  };
  const xOf = (v: unknown): unknown => (v !== null && typeof v === 'object' ? (v as Obj)['x-asf'] : undefined);
  const repos = Array.isArray(factory?.repositories) ? factory.repositories : [];
  for (const [i, r] of repos.entries()) block('repository.x-asf.schema.json', xOf(r), `repositories[${i}].x-asf`);
  const wd = factory?.workerDefaults as Obj | undefined;
  block('worker-defaults.x-asf.schema.json', xOf(wd), 'workerDefaults.x-asf');
  block('harness.x-asf.schema.json', xOf(wd?.harness), 'workerDefaults.harness.x-asf');
  block('network.x-asf.schema.json', xOf(factory?.networkPolicy), 'networkPolicy.x-asf');
  const integrations = Array.isArray(factory?.integrations) ? factory.integrations : [];
  for (const [i, g] of integrations.entries()) {
    block('integration.x-asf.schema.json', xOf(g), `integrations[${i}].x-asf`);
  }
  const stages = ((factory?.blueprint as Obj | undefined)?.stages ?? {}) as Record<string, Obj>;
  for (const [name, s] of Object.entries(stages)) {
    if (s?.['x-asf'] === undefined) continue;
    a.push(...checkXAsf('stage.x-asf.schema.json', s['x-asf'], 'factory.yaml', `blueprint.stages.${name}.x-asf`));
  }
  const fragments: BlueprintFragment[] = [];
  for (const [file, text] of Object.entries(tree)) {
    const m = /^x-asf\/packs\/([^/]+)\/blueprint\.yaml$/.exec(file);
    if (m) {
      fragments.push({ pack: m[1] as string, blueprint: parseYamlResource(file, text, 'asf', [])?.value });
      continue;
    }
    if (/^automations\/[^/]+\/automation\.md$/.test(file)) {
      const doc = parseMarkdownResource(file, text, 'asf', [])?.value;
      a.push(...checkXAsf('automation.x-asf.schema.json', doc?.['x-asf'], file, 'x-asf'));
      a.push(...checkProfile('automation.schema.json', doc, file));
    } else if (/^workers\/[^/]+\/worker\.md$/.test(file)) {
      const doc = parseMarkdownResource(file, text, 'asf', [])?.value;
      a.push(...checkXAsf('worker.x-asf.schema.json', doc?.['x-asf'], file, 'x-asf'));
      a.push(...checkProfile('worker.schema.json', doc, file));
    } else if (/^webhooks\/[^/]+\.yaml$/.test(file)) {
      const doc = parseYamlResource(file, text, 'asf', [])?.value;
      if (doc?.['x-asf'] !== undefined) a.push(...checkXAsf('webhook.x-asf.schema.json', doc['x-asf'], file, 'x-asf'));
      a.push(...checkProfile('webhook.schema.json', doc, file));
    } else if (/^runners\/[^/]+\.yaml$/.test(file)) {
      const doc = parseYamlResource(file, text, 'asf', [])?.value;
      if (doc?.['x-asf'] !== undefined) a.push(...checkXAsf('runner.x-asf.schema.json', doc['x-asf'], file, 'x-asf'));
      a.push(...checkProfile('runner.schema.json', doc, file));
    }
  }
  a.push(...checkLayout({ paths: Object.keys(tree).sort(), lockListed: null }));
  a.push(...checkBlueprint({ blueprint: factory?.blueprint, fragments }));
  problems.push(...a.filter((d) => d.severity === 'error').map(fmt));
  if (problems.length > 0 || !ofs.tree) return { problems, config: null };
  const r = effectiveFromOfs(ofs.tree, { ...opts, packs: { pack: null } });
  if (!r.ok) return { problems: r.problems.filter((d) => d.severity === 'error').map(fmt), config: null };
  return { problems: [], config: r.config };
}
