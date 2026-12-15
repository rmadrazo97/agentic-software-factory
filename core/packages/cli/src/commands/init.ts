// `factory init [path] --from-answers <json> [--no-lock]` (plan-ofs §4.2, §9, WP5): writes a new
// control repo's `.factory/` as an OFS tree (profile 1) from setup's answers, then installs the
// pinned packs into it (the vendored files, the blueprint and lock v2, as `factory install --update`).
// `poc-setup.sh --init-repo` calls it (WP8b) for a control repo with no `.factory/`; the values are
// those of its legacy `factory_yaml`, `policy_yaml` and `models_yaml` generators (and of `factory
// migrate`'s converter for the same answers). A root folder that does not exist yet is created.
//
// `--no-lock` writes the same tree without `factory.lock`: a lock-less tree (§8.4). Its vendored
// files are still written, because an OFS tree needs its foreman worker and blueprint to be valid;
// a lock-less tree's vendored text is never sent to a model, and a later `factory install --update`
// adopts those files (same bytes) and writes the lock.
//
// Nothing is written until every check passed, and an existing `.factory/` is never touched.
import { lstat, mkdir, mkdtemp, readdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { formatSpecProblem } from '@asf/api';
import { BUILT_IN_PACKS_ALLOW, LOCK_PACK_ORDER, packUrlAllowed } from '@asf/factory';
import { Document, stringify } from 'yaml';
import { z } from 'zod';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';
import { Refused, readSmallFile } from './install.js';
import { applyOfsInstall, lockSummary, OFS_ROOT, planOfsInstall, writeOfsFiles } from './install-ofs.js';

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const REPO = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;

/** The one model tier setup writes (`poc-setup.sh` `factory_yaml`, `models_yaml`). */
export const INIT_TIER = 'tier/coding-mid';
/** The run sandbox (§4.2): one runner file, the local VM. */
export const INIT_RUNNER = 'sandbox';

const PackSchema = z.strictObject({ git: z.string(), ref: z.string(), path: z.string().optional() });

const USD = z.number().positive().max(1_000_000);
/** A price row (`x-asf.models.prices.<model>`, decision 42): every field, USD per million tokens. */
const PriceRowSchema = z.strictObject({ input: USD, output: USD, cacheRead: USD, cacheWrite: USD, maxCallUsd: USD });

/**
 * WP8b (#203 Q1): the key route instead of the seat (§5.5, §5.9). The harness reads the provider's
 * key from the binding its `secretName` names (`ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY`); the
 * budgets are the ones a key route needs. Absent: the seat route, as setup writes it.
 */
const KeyRouteSchema = z.strictObject({
  provider: z.enum(['anthropic', 'openrouter']),
  /** `workerDefaults.x-asf.limits.maxBudgetUsd`. */
  maxBudgetUsd: USD,
  /** `x-asf.policy.ceilings.maxBudgetUsd`. */
  ceilingMaxBudgetUsd: USD,
  /** `x-asf.models.monthlyBudgetUsd` (decision 59: optional). */
  monthlyBudgetUsd: USD.optional(),
  /** `x-asf.models.prices` (decision 59: optional). */
  prices: z.record(z.string(), PriceRowSchema).optional(),
});

/** §5.9: the binding name a key route's harness auth names, by provider. */
export const KEY_ROUTE_SECRET = { anthropic: 'ANTHROPIC_API_KEY', openrouter: 'OPENROUTER_API_KEY' } as const;

/**
 * Setup's answers: the arguments of `poc-setup.sh`'s generators, plus the operations it asks for
 * (§7.1 rows 3, 6: setup writes those answers into the init PR from WP8b on).
 */
export const InitAnswersSchema = z.strictObject({
  /** The factory's name (a DNS label; setup derives it from the owner login). */
  name: z.string().regex(DNS_LABEL),
  /** The control repo, `owner/name`: the app's repository. */
  controlRepo: z.string().regex(REPO),
  /** The first app, in the control repo's root. */
  app: z.string().regex(DNS_LABEL),
  /** The exact harness version. */
  harnessVersion: z.string().regex(VERSION),
  /** The model id behind `tier/coding-mid` (write-once). */
  modelId: z.string().regex(MODEL),
  /** The development lane's review budget. */
  developmentMaxOpenPRs: z.number().int().min(0).max(999).default(2),
  /** The session lane's review budget; absent: no session lane. */
  sessionMaxOpenPRs: z.number().int().min(0).max(999).optional(),
  /** `ceilings.maxOpenPRs`. */
  ceilingMaxOpenPRs: z.number().int().min(0).max(999).default(3),
  /** The owner's yes to autopilot (guide 08). */
  autopilot: z.boolean().default(false),
  /** The pinned packs (`core` required): written to `x-asf.packs` and installed. */
  packs: z.record(z.string(), PackSchema).refine((p) => 'core' in p, 'packs.core is required'),
  /** WP8b (#203 Q1): the key route; absent: the seat route. */
  keyRoute: KeyRouteSchema.optional(),
  /**
   * WP8b (§7.1 row 37): the owner's attestation that the seat's extra usage is off, a date
   * (`x-asf.models.seat.extraUsageOffConfirmedAt`). Absent: not written (no run starts until it is).
   */
  extraUsageOffConfirmedAt: z.iso.date().optional(),
  /**
   * WP8b: `x-asf.deployment.mode` and `.clientWork`, setup's from the install's service.yaml verbatim
   * (as migrate carries them, §7.1 row 10). Absent: not written (the host's capability decides).
   */
  deployment: z
    .strictObject({ mode: z.enum(['local', 'cloud']).optional(), clientWork: z.boolean().optional() })
    .optional(),
  /** `x-asf.operations`, when setup asks. */
  operations: z
    .strictObject({
      dailyRunCap: z.number().int().min(0).max(1000).optional(),
      liveSteps: z.number().int().min(1).max(4).optional(),
    })
    .optional(),
});
export type InitAnswers = z.output<typeof InitAnswersSchema>;

const HEADER = [
  ' The factory as code: an Open Factory Spec 0.1 tree read as the ASF profile 1 (plan-ofs §4).',
  ' Written by `factory init`. Changes merge only by a human-reviewed pull request; the service reads',
  ' them at the protected head. `blueprint:` and the vendored files are written by `factory install`.',
].join('\n');

/**
 * `packs.allow` for the pins: unset when the built-in list allows every pin; else the built-in
 * patterns some pin uses and each other pin's URL (a local line replaces the built-in list, §8.4).
 */
export function initPacksAllow(gits: readonly string[]): string[] | undefined {
  if (gits.every((g) => packUrlAllowed(g, BUILT_IN_PACKS_ALLOW))) return undefined;
  const out: string[] = [];
  for (const g of gits) {
    const builtIn = BUILT_IN_PACKS_ALLOW.find((p) => packUrlAllowed(g, [p]));
    const entry = builtIn ?? g;
    if (!out.includes(entry)) out.push(entry);
  }
  return out;
}

/** `.factory/factory.yaml` before install adds `blueprint:` (§4.2). */
export function initFactoryYaml(a: InitAnswers): string {
  const [, owner, name] = REPO.exec(a.controlRepo) as RegExpExecArray;
  // Core first, then the add-ons in the lock's order (an unknown alias last; install refuses it).
  const rank = (x: string) => (LOCK_PACK_ORDER.includes(x) ? LOCK_PACK_ORDER.indexOf(x) : LOCK_PACK_ORDER.length);
  const packs = Object.fromEntries(
    Object.entries(a.packs)
      .sort(([x], [y]) => rank(x) - rank(y))
      .map(([alias, p]) => [alias, { git: p.git, ref: p.ref, ...(p.path === undefined ? {} : { path: p.path }) }]),
  );
  const allow = initPacksAllow(Object.values(a.packs).map((p) => p.git));
  const key = a.keyRoute;
  const policy: Record<string, unknown> = {
    mergeTiers: { approveMerge: { maxLines: 200, require: ['factory/verify'] } },
    ceilings: {
      maxTurns: 80,
      timeoutMinutes: 60,
      maxOpenPRs: a.ceilingMaxOpenPRs,
      models: [INIT_TIER],
      ...(key ? { maxBudgetUsd: key.ceilingMaxBudgetUsd } : {}),
    },
    dataBoundaries: { deny: ['.env*', 'secrets/**'] },
    ...(a.autopilot ? { autopilot: true } : {}),
    ...(allow ? { packs: { allow } } : {}),
  };
  const ops = a.operations && Object.keys(a.operations).length > 0 ? a.operations : undefined;
  // The seat route: the seat proxy supplies the credentials (§6.9). A key route names its binding.
  const secret = key ? KEY_ROUTE_SECRET[key.provider] : undefined;
  const models: Record<string, unknown> = {
    provider: key?.provider ?? 'anthropic',
    tiers: { [INIT_TIER]: a.modelId },
    ...(key?.prices ? { prices: key.prices } : {}),
    ...(key?.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: key.monthlyBudgetUsd } : {}),
    ...(a.extraUsageOffConfirmedAt !== undefined
      ? { seat: { extraUsageOffConfirmedAt: a.extraUsageOffConfirmedAt } }
      : {}),
  };
  const doc = new Document({
    schemaVersion: '0.1',
    name: a.name,
    codeForges: ['github'],
    repositories: [{ owner, name, 'x-asf': { apps: { [a.app]: { triggers: ['request'] } } } }],
    networkPolicy: { allowedHosts: [], 'x-asf': { packageMirrors: true } },
    ...(secret ? { secrets: [secret] } : {}),
    workerDefaults: {
      harness: {
        type: 'claude-code',
        model: INIT_TIER,
        auth: secret ? { source: 'secret', secretName: secret } : { source: 'environment' },
        'x-asf': { version: a.harnessVersion },
      },
      runner: INIT_RUNNER,
      'x-asf': {
        limits: { maxTurns: 60, timeoutMinutes: 45, ...(key ? { maxBudgetUsd: key.maxBudgetUsd } : {}) },
      },
    },
    'x-asf': {
      profile: 1,
      packs,
      models,
      policy,
      ...(a.deployment && Object.keys(a.deployment).length > 0 ? { deployment: a.deployment } : {}),
      ...(ops ? { operations: ops } : {}),
    },
  });
  doc.commentBefore = HEADER;
  return doc.toString();
}

const markdown = (frontmatter: Record<string, unknown>): string => `---\n${stringify(frontmatter)}---\n`;

/** Every file `factory init` writes before install, by path relative to `.factory/`. */
export function initFiles(a: InitAnswers): Map<string, string> {
  const files = new Map<string, string>();
  files.set('factory.yaml', initFactoryYaml(a));
  files.set(
    'automations/development/automation.md',
    markdown({
      displayName: 'Development requests',
      triggers: [{ provider: 'asf', event: 'request_received' }],
      stage: 'triage',
      'x-asf': { lane: 'request', maxOpenPRs: a.developmentMaxOpenPRs },
    }),
  );
  if (a.sessionMaxOpenPRs !== undefined) {
    files.set(
      'automations/attended/automation.md',
      markdown({
        displayName: 'Attended sessions',
        triggers: [{ provider: 'asf', event: 'session_started' }],
        stage: 'session',
        'x-asf': { lane: 'session', maxOpenPRs: a.sessionMaxOpenPRs },
      }),
    );
  }
  files.set(
    `runners/${INIT_RUNNER}.yaml`,
    stringify({
      description: 'The run sandbox (local mode: one Lima VM per live slot).',
      platform: { os: 'linux', linux: { dockerImage: 'asf-local-vm' } },
    }),
  );
  return files;
}

export interface InitOptions {
  fromAnswers?: string;
  /** commander's `--no-lock`: `lock` is false. */
  lock?: boolean;
}

/** Reads and checks the answers file; a refusal lists every problem. */
async function readAnswers(deps: CliDeps, path: string): Promise<InitAnswers> {
  const abs = resolve(deps.cwd, path);
  const bytes = await readSmallFile(abs, path);
  if (bytes === null) throw new CliError(`${abs} not found`);
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new CliError(`${path} is not JSON`, EXIT.refused);
  }
  const r = InitAnswersSchema.safeParse(raw);
  if (!r.success) {
    const why = r.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new CliError(`${path}: ${line(why)}`, EXIT.refused);
  }
  return r.data;
}

export async function initCommand(deps: CliDeps, path: string | undefined, o: InitOptions): Promise<ExitCode> {
  if (!o.fromAnswers) throw new CliError('init needs --from-answers <json>');
  const root = resolve(deps.cwd, path ?? '.');
  const base = join(root, OFS_ROOT);
  // WP8b: the root is checked before anything is fetched. A root that is not a folder is refused;
  // a missing one is created below (as `git init <dir>` does) and removed again on a refusal.
  // The root by stat (a link to a folder is that folder); .factory/ itself by lstat below.
  const rootSt = await stat(root).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw new CliError(`${root} cannot be checked (${e.code ?? 'error'})`, EXIT.refused);
  });
  if (!rootSt && (await lstat(root).catch(() => null))?.isSymbolicLink()) {
    throw new CliError(`${root} is a symbolic link to nothing; point it at a folder or remove it`, EXIT.refused);
  }
  if (rootSt && !rootSt.isDirectory()) {
    throw new CliError(`${root} is not a folder; init writes .factory/ into a folder`, EXIT.refused);
  }
  const st = rootSt ? await lstat(base).catch(() => null) : null;
  if (st && (!st.isDirectory() || (await readdir(base)).length > 0)) {
    throw new CliError(`${base} already exists; init writes a new tree only`, EXIT.refused);
  }
  const answers = await readAnswers(deps, o.fromAnswers);
  const files = initFiles(answers);
  const existing = new Map([...files].map(([p, t]) => [p, new TextEncoder().encode(t)]));
  const s = await deps.loadSpecLock();
  const writeLock = o.lock !== false;
  // Created here only when absent; `created` is then the topmost folder made, removed on failure.
  const created = rootSt ? undefined : await mkdir(root, { recursive: true });
  let done = false;
  try {
    const r = await planOfsInstall(deps, s, files.get('factory.yaml') as string, existing);
    // The whole tree is built in a fresh folder beside it, then renamed into place: a failure part
    // way leaves no half-written .factory/, and nothing is written through a link.
    const stage = await mkdtemp(join(root, '.factory-init-'));
    try {
      // The init files (automations, the runner) first; install writes factory.yaml with its blueprint.
      await writeOfsFiles(stage, new Map([...files].filter(([p]) => p !== 'factory.yaml')));
      await applyOfsInstall(stage, r, { oldFactoryYaml: null, oldLock: null, writeLock });
      const now = await lstat(base).catch(() => null);
      if (now) {
        if (!now.isDirectory() || (await readdir(base)).length > 0) {
          throw new CliError(`${base} appeared while init ran; refusing`, EXIT.refused);
        }
        await rmdir(base);
      }
      await rename(join(stage, OFS_ROOT), base);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
    deps.io.out(
      `${OFS_ROOT}: ${files.size + r.plan.vendored.size} files written${
        writeLock ? `; ${OFS_ROOT}/factory.lock written (${lockSummary(r.plan.lock)})` : ' (no lock: --no-lock)'
      }`,
    );
    deps.io.out('Commit it on a branch and open a pull request: the factory definition is merged by a person.');
    done = true;
    return EXIT.ok;
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    for (const p of e.problems) deps.io.out(line(formatSpecProblem(p)));
    deps.io.err(`${root}: init refused; nothing written`);
    return EXIT.refused;
  } finally {
    // Nothing written: the folders init made are removed again (only while still empty).
    if (!done && created !== undefined) await removeEmptyUpTo(root, created);
  }
}

/** Removes `dir` and its parents up to and including `top` while each is an empty folder. */
async function removeEmptyUpTo(dir: string, top: string): Promise<void> {
  let d = dir;
  for (;;) {
    try {
      await rmdir(d);
    } catch {
      return;
    }
    if (d === top) return;
    const up = resolve(d, '..');
    if (up === d) return;
    d = up;
  }
}
