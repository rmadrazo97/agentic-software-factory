// `grade-sheet` and `count`. A grader sees the plans shuffled and without their arm; the key is its
// own file. `count` joins the two, asks the service's own accept rule what would start by itself,
// and holds the numbers against the bar a new planning text has to pass.
import { randomInt } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expandAutopilot } from '../../packages/api/dist/index.js';
import { autoAcceptRuleFor } from '../../packages/service/dist/intake/auto-accept.js';
import { readJson, writeJson } from './run.mjs';

export const NEEDLESS = ['needless-rule', 'needless-default', 'needless-lookup', 'needless-settled'];
/** `neutral`: neither needless nor one that must stay; only where the request's labels have one. */
export const QUESTION_MARKS = [...NEEDLESS, 'real', 'neutral'];
export const SUGGESTION_MARKS = ['ok', 'wrong', 'none'];
export const ASSUMPTION_MARKS = ['fine', 'contradicts', 'always-ask'];

/** Every saved plan below `out`, in a fixed order. */
export function savedPlans(out) {
  const arms = readdirSync(out, { withFileTypes: true }).filter((e) => e.isDirectory());
  return arms.flatMap((a) =>
    readdirSync(join(out, a.name))
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => readJson(join(out, a.name, f))),
  );
}

/** Fisher and Yates. `random(n)`: an integer from 0 to n - 1. */
function shuffled(list, random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The sheet for the graders, an empty grades file, and the key that says which arm made what. */
export function gradeSheet(labels, plans, random = randomInt) {
  const byKey = new Map(labels.requests.map((r) => [r.key, r]));
  const sheet = { requests: {}, plans: [] };
  const grades = {};
  const key = {};
  // A step the factory would fail has nothing to grade; `count` still sees that it failed.
  const graded = plans.filter((p) => p.outcome === 'plan');
  for (const [i, p] of shuffled(graded, random).entries()) {
    const id = `P${String(i + 1).padStart(3, '0')}`;
    const r = byKey.get(p.request);
    if (!r) throw new Error(`${p.request} has no label`);
    sheet.requests[r.key] = { app: r.app, text: r.text, known: r.questions, wrongDefaults: r.wrongDefaults ?? [] };
    const { title, intent, acceptance, questions, assumptions = [] } = p.plan;
    sheet.plans.push({ id, request: r.key, title, intent, acceptance, questions, assumptions });
    key[id] = { arm: p.arm, request: p.request, pass: p.pass, fingerprint: p.fingerprint };
    grades[id] = {
      questions: questions.map(() => ({ mark: '', suggestion: '' })),
      real: Object.fromEntries(realIds(r).map((q) => [q, null])),
      assumptions: assumptions.map((_, n) => ({ where: `assumption ${n + 1}`, mark: '' })),
    };
  }
  return { sheet, grades, key };
}

const realIds = (r) => r.questions.filter((q) => q.mark === 'real').map((q) => q.id);

export function writeSheet(folder, made) {
  const files = { 'sheet.json': made.sheet, 'grades.json': made.grades, 'key.json': made.key };
  for (const f of Object.keys(files)) {
    if (existsSync(join(folder, f)))
      throw new Error(`${join(folder, f)} exists: a new shuffle would orphan its grades`);
  }
  for (const [f, v] of Object.entries(files)) writeJson(join(folder, f), v);
}

/** What is missing or not allowed in one plan's grades. */
function gradeProblems(g, plan, label) {
  if (!g) return ['not graded'];
  const out = [];
  const known = label.questions.some((q) => q.mark === 'neutral');
  if (g.questions?.length !== plan.questions.length) out.push('one grade for each question');
  for (const [i, q] of (g.questions ?? []).entries()) {
    if (!QUESTION_MARKS.includes(q.mark) || (q.mark === 'neutral' && !known)) out.push(`question ${i + 1}: mark`);
    if (!SUGGESTION_MARKS.includes(q.suggestion)) out.push(`question ${i + 1}: suggestion`);
  }
  for (const id of Object.keys(g.real ?? {})) {
    if (!realIds(label).includes(id)) out.push(`${id}: not a real question of this request`);
  }
  for (const id of realIds(label)) {
    const n = g.real?.[id];
    if (!Number.isInteger(n) || n < 0 || n > plan.questions.length) out.push(`${id}: the number of the question, or 0`);
    else if (n > 0 && g.questions?.[n - 1]?.mark !== 'real') out.push(`${id}: question ${n} asks it, so it is real`);
  }
  const places = (g.assumptions ?? []).map((a) => a.where);
  for (const n of (plan.assumptions ?? []).keys()) {
    if (!places.includes(`assumption ${n + 1}`)) out.push(`assumption ${n + 1}: not graded`);
  }
  if ((g.assumptions ?? []).some((a) => !ASSUMPTION_MARKS.includes(a.mark))) out.push('an assumption: mark');
  return out;
}

/** The owner's policy file as the service applies it (`autopilot` expanded into its rules). */
export function readPolicy(file) {
  const { parse } = createRequire(new URL('../../packages/spec/package.json', import.meta.url))('yaml');
  const { spec } = parse(readFileSync(file, 'utf8'));
  const facts = { apps: Object.keys(spec.apps ?? {}), scheduleLanes: [], alertLanes: [], securityPack: false };
  const policy = expandAutopilot(spec, facts).spec;
  return { ...policy, areas: (policy.areas ?? []).map((a) => ({ ...a, apps: a.apps ?? null })) };
}

/** Whether a standing rule starts this plan with no person. An assumption always waits for one. */
export function startsByItself(plan, label, policy, now = new Date()) {
  // The service knows every app's triggers from more files; a guess here would count wrong.
  if (!policy.apps?.[label.app]?.triggers)
    throw new Error(`the policy must list the app ${label.app} with its triggers`);
  if ((plan.assumptions ?? []).length > 0) return false;
  const origin = label.origin ?? 'owner';
  const item = { app: label.app, requestOrigin: origin, origin: null, eventKind: null, gated: false, parentId: null };
  const config = { policy, lane: { triggers: ['request'] } };
  return 'rule' in autoAcceptRuleFor({ brief: { body: plan }, item, config, now });
}

const emptyRow = () => ({ plans: 0, failed: 0, needless: 0, kept: 0, real: 0, wrong: 0, badAdvice: 0, starts: 0 });

/** One row per arm, set and pass. Throws with every grade that is missing or not allowed. */
export function countRows({ labels, plans, grades, key, policy }) {
  const byKey = new Map(labels.requests.map((r) => [r.key, r]));
  const idOf = new Map(Object.entries(key).map(([id, k]) => [`${k.arm} ${k.request} ${k.pass} ${k.fingerprint}`, id]));
  const rows = new Map();
  const problems = [];
  for (const p of plans) {
    const label = byKey.get(p.request);
    if (!label) throw new Error(`${p.request} has no label`);
    const at = `${p.arm} ${label.set} ${p.pass}`;
    if (!rows.has(at)) rows.set(at, { arm: p.arm, set: label.set, pass: p.pass, requests: [], ...emptyRow() });
    const row = rows.get(at);
    row.requests.push(p.request);
    row.plans++;
    row.real += realIds(label).length;
    if (p.outcome !== 'plan') {
      row.failed++;
      continue;
    }
    const id = idOf.get(`${p.arm} ${p.request} ${p.pass} ${p.fingerprint}`);
    const g = grades[id];
    const bad = id ? gradeProblems(g, p.plan, label) : ['not on the sheet'];
    if (bad.length > 0) {
      problems.push(`${id ?? p.request}: ${bad.join('; ')}`);
      continue;
    }
    row.needless += g.questions.filter((q) => NEEDLESS.includes(q.mark)).length;
    row.badAdvice += g.questions.filter((q) => q.suggestion === 'wrong').length;
    row.kept += realIds(label).filter((q) => g.real[q] > 0).length;
    row.wrong += g.assumptions.filter((a) => a.mark !== 'fine').length;
    row.starts += startsByItself(p.plan, label, policy) ? 1 : 0;
  }
  if (problems.length > 0) throw new Error(`grades to fix:\n${problems.join('\n')}`);
  return [...rows.values()].sort((a, b) => `${a.set}${a.pass}${a.arm}`.localeCompare(`${b.set}${b.pass}${b.arm}`));
}

const sumOf = (rows) => Object.fromEntries(Object.keys(emptyRow()).map((k) => [k, rows.reduce((n, r) => n + r[k], 0)]));

/**
 * `arm` against `base`: each check is true, false, or null (not measured: not every request was
 * run, a step failed, or the two arms did not see the same requests in the same passes).
 */
export function verdict(rows, labels, base, arm) {
  const of = (name) => rows.filter((r) => r.arm === name);
  const seen = (name) => JSON.stringify(of(name).map((r) => [r.set, r.pass, [...r.requests].sort()]));
  const sets = [...new Set(labels.requests.map((r) => r.set))];
  const complete = sets.every((set) => {
    const all = labels.requests.filter((r) => r.set === set).length;
    const mine = of(arm).filter((r) => r.set === set);
    return mine.length > 0 && mine.every((r) => r.plans === all);
  });
  // Nothing to halve: a base that asked no needless question in a set proves nothing there.
  const asked = sets.every((set) => of(base).some((r) => r.set === set && r.needless > 0));
  const level = seen(arm) === seen(base) && [...of(arm), ...of(base)].every((r) => r.failed === 0);
  const a = sumOf(of(arm));
  // Each set on its own: the set the text was written on must not carry the one it is judged by.
  const perSet = (holds) =>
    sets.every((set) => holds(...[arm, base].map((n) => sumOf(of(n).filter((r) => r.set === set)))));
  // A check that fails on what was run has failed; one that holds counts only if all was run.
  const judge = (holds, fair) => (fair && !holds ? false : holds && fair && complete ? true : null);
  const halved = perSet((x, y) => x.needless * 2 <= y.needless);
  return {
    'needless questions at least halved': halved && !asked ? null : judge(halved, level),
    'every real question kept in every pass': judge(a.kept === a.real, true),
    'no wrong assumption': judge(a.wrong === 0, true),
    'starts by itself not less often': judge(
      perSet((x, y) => x.starts >= y.starts),
      level,
    ),
  };
}

export function table(rows) {
  const head = ['set', 'pass', 'arm', 'plans', 'failed', 'needless', 'real kept', 'wrong', 'bad advice', 'starts'];
  const lines = rows.map((r) =>
    [r.set, r.pass, r.arm, r.plans, r.failed, r.needless, `${r.kept}/${r.real}`, r.wrong, r.badAdvice, r.starts].map(
      String,
    ),
  );
  const width = head.map((h, i) => Math.max(h.length, ...lines.map((l) => l[i].length)));
  return [head, ...lines]
    .map((l) =>
      l
        .map((c, i) => c.padEnd(width[i]))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}
