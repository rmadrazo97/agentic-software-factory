// One triage step as the factory's service starts it, outside the service. Everything that decides
// what the model sees comes from the built packages (the pack loader, the harness, the service's
// own triage code): run `pnpm run build` first. One part is a stand-in until those packages have it:
// `assumptions` (the block below and its check in `readOutput`). Then import the packages' own rule
// for when to offer the field and their schema, and delete the copy.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, relative, sep } from 'node:path';
import {
  mask,
  STEP_LIMITS,
  splitClassification,
  splitExplain,
  stepOutputJsonSchema,
  withClassification,
} from '../../packages/api/dist/index.js';
import { buildLaunchPlan, parseClaudeResult, resolveOptions } from '../../packages/harness-claude/dist/index.js';
import { triageOutcome, triageTurnsFor } from '../../packages/service/dist/intake/triage.js';
import { explainKitFor } from '../../packages/service/dist/visuals/explain.js';
import { loadAddOnPack, loadPackOrThrow } from '../../packages/spec/dist/index.js';

/** Build output and packages in a pack folder: not part of the pack. */
const NOT_PACK = new Set(['node_modules', 'dist']);

function packFiles(dir) {
  const files = new Map();
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const rel = relative(dir, join(e.parentPath, e.name)).split(sep).join('/');
    if (e.isFile() && !rel.split('/').some((p) => NOT_PACK.has(p))) files.set(rel, readFileSync(join(dir, rel)));
  }
  return files;
}

// The field a new planning text may ask for. Offered only to an arm whose text names it, so an
// older text gets the schema it always had. 1 to 5 texts, as long as a question may be. No limit on
// questions and assumptions together: a plan with too many is graded with all of them.
const ASSUMPTIONS_MAX = 5;
const asksAssumptions = (kitText) => kitText.includes('`assumptions`');
function withAssumptions(schema) {
  const items = { type: 'string', minLength: 1, maxLength: STEP_LIMITS.question };
  const assumptions = { type: 'array', minItems: 1, maxItems: ASSUMPTIONS_MAX, items };
  return { ...schema, properties: { ...schema.properties, assumptions } };
}

/**
 * An arm: what its pack folder makes of a triage step. `visual`: the visual pack's folder, when the
 * apps have its explain skill attached (it joins the kit and the schema), else null.
 */
export async function loadArm(name, dir, visual) {
  const pack = loadPackOrThrow({ files: packFiles(dir), origin: null });
  let kitText = pack.kitText.triage;
  let schema = withClassification(stepOutputJsonSchema('triage'));
  const assumptions = asksAssumptions(kitText);
  if (assumptions) schema = withAssumptions(schema);
  if (visual) {
    const contents = loadAddOnPack('visual', { files: packFiles(visual) });
    const config = {
      addOnPacks: { visual: {} },
      apps: { app: { skills: [{ source: 'pack', alias: 'visual', ref: 'visual:explain' }] } },
      policy: {},
    };
    const ctx = { packSource: { loadVisual: async () => contents } };
    const offered = await explainKitFor(ctx, config, 'app', 'triage', kitText, schema);
    if (!offered) throw new Error('the visual pack has no explain skill');
    kitText = offered.kitText;
    schema = offered.outputSchema;
  }
  return { name, kitText, schema, assumptions, explain: visual !== null, stdinOf: (r) => pack.triageStdin(r, process.env.NOTES_FILE ? readFileSync(process.env.NOTES_FILE, 'utf8') : '') };
}

/** The CLI's real path (an update moves the link, not this file) and its version. */
export function findClaude(given) {
  const found =
    given ??
    process.env.PATH.split(delimiter)
      .map((p) => join(p, 'claude'))
      .find((p) => existsSync(p));
  if (!found || !existsSync(found)) throw new Error('claude not found: pass --claude <path>');
  const path = realpathSync(found);
  return { path, version: execFileSync(path, ['--version'], { encoding: 'utf8' }).trim() };
}

/**
 * The argv, environment, stdin and files of one step. The harness builds them; two things differ
 * from the service's launch, all because this machine is a person's and not a sandbox:
 * - HOME is the real one (the sign-in lives there), so no settings source is read at all, and the
 *   memory and bundled skills are off. The sandbox's own HOME has none of them.
 * - `--verbose` makes the output list what was loaded (`readOutput` refuses a step that had more).
 */
export function launchOf(arm, requestText, { claude, model }) {
  const turns = triageTurnsFor(arm.stdinOf(requestText).length - arm.stdinOf('').length + (process.env.NOTES_FILE ? readFileSync(process.env.NOTES_FILE, 'utf8').length : 0));
  const plan = buildLaunchPlan(resolveOptions({ binaryPath: claude.path, pinnedRoot: null, home: homedir() }), {
    kind: 'triage',
    modelId: model,
    maxTurns: turns,
    ...(turns !== STEP_LIMITS.triageTurns ? { triageTurns: turns } : {}),
    outputSchema: arm.schema,
    kitText: arm.kitText,
    stdinText: arm.stdinOf(requestText),
  });
  const argv = [...plan.argv];
  argv[argv.indexOf('--setting-sources') + 1] = '';
  argv.push('--verbose');
  const env = {
    ...plan.env,
    USER: process.env.USER ?? '',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1',
  };
  return { ...plan, argv, env };
}

/**
 * Names one exact step: a changed text, schema, request, model or CLI never passes for a saved one.
 * The CLI counts because each version brings a system prompt of its own.
 */
export function fingerprint(arm, requestText, { claude, model }) {
  const parts = [arm.kitText, arm.stdinOf(requestText), JSON.stringify(arm.schema), model, claude.version];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

// Read only from the CLI's own words, never from the model's (a request may talk about limits).
const LIMIT_RE = /(usage|session|weekly|5-hour|opus|your) limit|limit reached|out of (extra )?usage/i;

/**
 * What of this machine reached the step: must be nothing. The plugins built into the CLI are in the
 * sandbox too. Skills are not looked at: without the tool for them the model is never told of any.
 * A list that is not there (another CLI version) proves nothing, so it counts as a leak. Only
 * `memory_paths` may be missing: the CLI leaves it out when the memory is off.
 */
function leaksOf(init) {
  if (!init) return ['no init event'];
  const missing = ['tools', 'mcp_servers', 'plugins'].filter((k) => !Array.isArray(init[k]));
  if (missing.length > 0) return missing.map((k) => `no ${k} in the init event`);
  return [
    ...init.tools.filter((t) => t !== 'StructuredOutput'),
    ...init.mcp_servers.map((s) => s.name),
    ...init.plugins.filter((p) => p.path !== 'builtin').map((p) => p.name),
    ...Object.values(init.memory_paths ?? {}),
  ];
}

/**
 * The CLI's output as `{ stop: 'limit' | 'crash' | 'leak', why }` (not a plan: nothing is saved) or
 * `{ outcome, reason?, plan?, ... }` (a result, also when the factory would fail the step on it).
 */
export function readOutput(stdout, { arm, timedOut }) {
  // A planning step takes about a minute: one that hangs is this machine's fault, not the text's.
  if (timedOut) return { stop: 'crash', why: 'no answer in time' };
  let events = [];
  try {
    events = JSON.parse(stdout);
  } catch {}
  const init = events.find?.((e) => e.type === 'system' && e.subtype === 'init');
  const last = events.findLast?.((e) => e.type === 'result');
  const leaks = init || last ? leaksOf(init) : [];
  if (leaks.length > 0) return { stop: 'leak', why: leaks.join(', ') };
  const result = parseClaudeResult(JSON.stringify(last ?? null));
  // The CLI failed, not the model (a limit, no network, not signed in): the text is the CLI's own.
  // Any other failed step has the model's words in `result`, so nothing is looked for there.
  if (!last || result.errorCode === 'plan-limit' || result.errorCode === 'crash') {
    const said = last ? String(last.result ?? '') : stdout;
    const limit = result.errorCode === 'plan-limit' || LIMIT_RE.test(said);
    return { stop: limit ? 'limit' : 'crash', why: said.slice(0, 200) };
  }
  const facts = {
    costUsd: result.reportedCostUsd ?? null,
    turns: result.turns,
    usage: last?.usage ?? null,
    raw: last?.structured_output ?? null,
  };
  const failed = (reason) => ({ ...facts, outcome: 'failed', reason });
  // Split as the service does before its strict check.
  const { classification, rest } = splitClassification(result.structured, true);
  const { assumptions, ...body } = splitExplain(rest, arm.explain).rest ?? {};
  const given = assumptions === undefined ? [] : arm.assumptions && Array.isArray(assumptions) ? assumptions : [null];
  const bad = given.some((a) => typeof a !== 'string' || a === '' || a.length > STEP_LIMITS.question);
  const o = triageOutcome({ result: { ...result, structured: body }, timedOut: false, killed: false }, mask);
  if (o.kind !== 'draft') return failed(result.errorCode ?? o.reason);
  if (bad || given.length > ASSUMPTIONS_MAX) return failed('bad-assumptions');
  const plan = { ...o.body, ...classification, ...(given.length > 0 ? { assumptions: given.map(mask) } : {}) };
  return { ...facts, outcome: 'plan', plan };
}
