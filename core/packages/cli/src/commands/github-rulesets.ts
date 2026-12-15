// `factory github rulesets check|apply <owner/name>` (plan-ofs §7.1 row 45, §9; WP8b): the committed
// rulesets (`core/github/rulesets/*.json`) against a repository's live ones, through the person's own
// `gh` session, as `poc-setup.sh --init-repo` applies them. Local; the service is never asked.
//   check  exit 0 when every committed ruleset is live and nowhere weaker; 1 lists each drift.
//   apply  creates each committed ruleset that is missing, updates each that differs (by name).
// "Weaker" (fail closed): a ruleset missing or not `active`; another target or conditions; a bypass
// actor the committed file does not list; a committed rule missing; a committed `true` that is not
// true, a number below the committed one, a list with an entry the committed list lacks, or another
// string. Anything the committed file does not set is the repository's own (stronger is fine).
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliDeps, GitResult } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

/** The rulesets folder of this checkout (dist/commands → core/github/rulesets). */
export function defaultRulesetsDir(): string {
  return fileURLToPath(new URL('../../../../github/rulesets/', import.meta.url));
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface CommittedRuleset {
  file: string;
  name: string;
  body: Obj;
}

export async function readCommittedRulesets(dir: string): Promise<CommittedRuleset[]> {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  if (names.length === 0) throw new CliError(`no committed ruleset in ${dir}`);
  const out: CommittedRuleset[] = [];
  for (const file of names) {
    let body: unknown;
    try {
      body = JSON.parse(await readFile(join(dir, file), 'utf8'));
    } catch {
      throw new CliError(`${join(dir, file)} is not JSON`);
    }
    if (!isObj(body) || typeof body.name !== 'string') throw new CliError(`${join(dir, file)} has no name`);
    out.push({ file, name: body.name, body });
  }
  return out;
}

/** Key order is not meaning: GitHub returns its own order. Lists keep theirs. */
const canonical = (v: Json): Json =>
  Array.isArray(v)
    ? v.map(canonical)
    : isObj(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical(v[k] as Json)]),
        )
      : v;
const same = (a: Json, b: Json): boolean => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/**
 * The boolean parameters where `true` is the stricter value (a committed `false` there allows a
 * live `true`). Any other boolean must equal the committed value: for some, such as
 * `update_allows_fetch_and_merge`, `true` is the permissive one.
 */
const STRICTER_WHEN_TRUE: ReadonlySet<string> = new Set([
  'dismiss_stale_reviews_on_push',
  'require_code_owner_review',
  'require_last_push_approval',
  'required_review_thread_resolution',
  'strict_required_status_checks_policy',
]);

/** Where `live` is weaker than `want` under `at`; [] when it is as strong or stronger. */
function weaker(want: Json, live: Json | undefined, at: string): string[] {
  if (live === undefined) return [`${at} is not set`];
  if (typeof want === 'boolean') {
    const key = at.slice(at.lastIndexOf('.') + 1);
    if (STRICTER_WHEN_TRUE.has(key)) return want && live !== true ? [`${at} is ${JSON.stringify(live)}, not true`] : [];
    return live === want ? [] : [`${at} is ${JSON.stringify(live)}, not ${want}`];
  }
  if (typeof want === 'number') {
    return typeof live === 'number' && live >= want ? [] : [`${at} is ${JSON.stringify(live)}, below ${want}`];
  }
  if (Array.isArray(want)) {
    if (!Array.isArray(live)) return [`${at} is not a list`];
    const extra = live.filter((x) => !want.some((w) => same(w, x)));
    return extra.length > 0 ? [`${at} also allows ${extra.map((x) => JSON.stringify(x)).join(', ')}`] : [];
  }
  if (isObj(want)) {
    if (!isObj(live)) return [`${at} is not an object`];
    return Object.entries(want).flatMap(([k, v]) => weaker(v, live[k], `${at}.${k}`));
  }
  return same(want, live) ? [] : [`${at} is ${JSON.stringify(live)}, not ${JSON.stringify(want)}`];
}

/** The drifts of one live ruleset (null: missing) against its committed file. */
export function rulesetDrift(want: CommittedRuleset, live: Obj | null): string[] {
  const n = want.name;
  if (!live) return [`${n}: missing`];
  const out: string[] = [];
  if (live.enforcement !== 'active') out.push(`${n}: enforcement is ${JSON.stringify(live.enforcement ?? null)}`);
  for (const k of ['target', 'conditions'] as const) {
    if (want.body[k] !== undefined && !same(want.body[k] as Json, (live[k] ?? null) as Json)) {
      out.push(`${n}: ${k} differs from the committed file`);
    }
  }
  // GitHub leaves bypass_actors out for a caller who is not an admin: not compared is a drift.
  if (!Array.isArray(live.bypass_actors)) {
    out.push(`${n}: bypass actors cannot be read (gh needs admin on the repository); not compared`);
  }
  const bypass = Array.isArray(live.bypass_actors) ? live.bypass_actors : [];
  const allowed = Array.isArray(want.body.bypass_actors) ? want.body.bypass_actors : [];
  for (const a of bypass) {
    const key = isObj(a)
      ? { actor_id: a.actor_id ?? null, actor_type: a.actor_type ?? null, bypass_mode: a.bypass_mode ?? null }
      : a;
    const ok = allowed.some((w) => isObj(w) && isObj(key) && same(w, key));
    if (!ok) out.push(`${n}: bypass actor ${JSON.stringify(key)} is not in the committed file`);
  }
  const rules = Array.isArray(live.rules) ? live.rules.filter(isObj) : [];
  for (const r of Array.isArray(want.body.rules) ? want.body.rules.filter(isObj) : []) {
    const got = rules.find((x) => x.type === r.type);
    if (!got) {
      out.push(`${n}: rule ${String(r.type)} is missing`);
      continue;
    }
    if (isObj(r.parameters)) {
      out.push(...weaker(r.parameters, got.parameters, `rules.${String(r.type)}`).map((d) => `${n}: ${d}`));
    }
  }
  return out;
}

/** Runs `gh` with `args` (and JSON on stdin); a missing `gh` is an error, a refusal is returned. */
async function gh(deps: CliDeps, args: readonly string[], input?: string): Promise<GitResult> {
  if (!deps.gh) throw new CliError('the GitHub CLI (gh) is not available here');
  return deps.gh(args, input);
}

function firstLine(s: string): string {
  return line(s.split('\n').find((l) => l.trim() !== '') ?? '').slice(0, 200);
}

async function liveRulesets(deps: CliDeps, repo: string): Promise<Map<string, { id: number; body: Obj }>> {
  const list = await gh(deps, ['api', `repos/${repo}/rulesets`, '--paginate']);
  if (list.code !== 0) throw new CliError(`gh cannot list the rulesets of ${repo}: ${firstLine(list.stderr)}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(list.stdout || '[]');
  } catch {
    throw new CliError(`gh returned no ruleset list for ${repo}`);
  }
  const out = new Map<string, { id: number; body: Obj }>();
  for (const s of Array.isArray(parsed) ? parsed : []) {
    if (!isObj(s) || typeof s.id !== 'number' || typeof s.name !== 'string') continue;
    // The list holds no rules: each is read whole.
    const one = await gh(deps, ['api', `repos/${repo}/rulesets/${s.id}`]);
    if (one.code !== 0) throw new CliError(`gh cannot read ruleset ${line(s.name)}: ${firstLine(one.stderr)}`);
    let body: unknown;
    try {
      body = JSON.parse(one.stdout);
    } catch {
      throw new CliError(`gh returned no ruleset for ${line(s.name)}`);
    }
    if (isObj(body)) out.set(s.name, { id: s.id, body });
  }
  return out;
}

export interface RulesetsOptions {
  /** The committed folder (default: this checkout's `core/github/rulesets`). */
  dir?: string;
}

export async function githubRulesetsCommand(
  deps: CliDeps,
  action: 'check' | 'apply',
  repo: string,
  o: RulesetsOptions = {},
): Promise<ExitCode> {
  if (!REPO.test(repo)) throw new CliError('the repository is <owner>/<name>');
  const committed = await readCommittedRulesets(o.dir ?? defaultRulesetsDir());
  const live = await liveRulesets(deps, repo);
  let drifts = 0;
  for (const want of committed) {
    const have = live.get(want.name) ?? null;
    const d = rulesetDrift(want, have?.body ?? null);
    if (action === 'check') {
      if (d.length === 0) deps.io.out(`${line(want.name)}: as committed (${want.file})`);
      for (const x of d) deps.io.out(line(x));
      drifts += d.length;
      continue;
    }
    if (d.length === 0) {
      deps.io.out(`${line(want.name)}: as committed; unchanged`);
      continue;
    }
    const body = JSON.stringify(want.body);
    const r = have
      ? await gh(deps, ['api', '-X', 'PUT', `repos/${repo}/rulesets/${have.id}`, '--input', '-'], body)
      : await gh(deps, ['api', '-X', 'POST', `repos/${repo}/rulesets`, '--input', '-'], body);
    if (r.code !== 0) {
      deps.io.err(`GitHub refused ruleset ${line(want.name)}: ${firstLine(r.stderr)}`);
      drifts += 1;
      continue;
    }
    deps.io.out(`${line(want.name)}: ${have ? 'updated' : 'created'}`);
  }
  if (action === 'check' && drifts > 0) {
    deps.io.err(
      `${repo}: ${drifts} drift${drifts === 1 ? '' : 's'} from core/github/rulesets; factory github rulesets apply ${repo}`,
    );
  }
  return drifts === 0 ? EXIT.ok : EXIT.refused;
}
