// node --test scripts/triage-test/*.test.mjs (after `pnpm run build`). No call to a model: the CLI is
// `fixture/claude.mjs`, and the requests are made up.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { countRows, gradeSheet, readPolicy, savedPlans, startsByItself, verdict } from './grade.mjs';
import { loadArm, readOutput } from './launch.mjs';
import { callClaude } from './run.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const PACK = here('../../../packs/core');
const VISUAL = here('../../../packs/visual');
const LABELS = JSON.parse(readFileSync(here('fixture/labels.json'), 'utf8'));
const POLICY = here('fixture/policy.yaml');

const root = mkdtempSync(join(tmpdir(), 'triage-test-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
const claude = join(root, 'claude');
const start = `exec "${process.execPath}" "${here('fixture/claude.mjs')}" "$@"\n`;
writeFileSync(claude, `#!/bin/sh\n${start}`, { mode: 0o755 });
const newer = join(root, 'claude-newer');
writeFileSync(newer, `#!/bin/sh\n[ "$1" = --version ] && echo 0.0.2 && exit\n${start}`, { mode: 0o755 });

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(root, 't-'));
});

/** A labels file whose requests make the stand-in reply as given. */
function labelsOf(...replies) {
  const file = join(dir, 'labels.json');
  const request = (r, i) => ({
    key: `T-${i + 1}`,
    app: 'bakery',
    set: 'write',
    text: `T\n\nReply: ${r}`,
    questions: [],
  });
  writeFileSync(file, JSON.stringify({ requests: replies.map(request) }));
  return file;
}

function cli(command, args, env = {}) {
  const r = spawnSync(process.execPath, [here('triage-test.mjs'), command, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { code: r.status, out: r.stdout + r.stderr };
}
const run = (labels, ...more) =>
  cli('run', [
    '--labels',
    labels,
    '--out',
    join(dir, 'out'),
    '--model',
    'm',
    '--arm',
    `a=${PACK}`,
    '--claude',
    claude,
    ...more,
  ]);
const saved = (file) => JSON.parse(readFileSync(join(dir, 'out', file), 'utf8'));

test('run starts the step as the factory does, with nothing of this machine', () => {
  const r = cli(
    'run',
    [
      '--labels',
      labelsOf('plain'),
      '--out',
      join(dir, 'out'),
      '--model',
      'm',
      '--arm',
      `a=${PACK}`,
      '--claude',
      claude,
    ],
    { CLAUDE_EFFORT: 'max', MY_SECRET: 'x' },
  );
  assert.equal(r.code, 0, r.out);
  const p = saved('a/T-1.p1.json');
  const started = JSON.parse(p.plan.intent);
  assert.deepEqual(started.workFolder, []);
  assert.deepEqual([started.settings, started.tools], ['', '']);
  assert.ok(
    started.env.every((k) => k.startsWith('CLAUDE_CODE_DISABLE_')),
    started.env.join(),
  );
  for (const what of ['AUTO_MEMORY', 'CLAUDE_MDS', 'BUNDLED_SKILLS']) {
    assert.ok(started.env.includes(`CLAUDE_CODE_DISABLE_${what}`), what);
  }
  assert.equal(started.turns, '2');
  assert.equal(existsSync(started.cwd), false, 'its folder is gone');
  assert.equal(started.kit, '# Factory step: triage');
  assert.deepEqual([p.outcome, p.costUsd, p.version, p.plan.kind], ['plan', 0.01, '0.0.1 (made up)', 'small-feature']);
  assert.ok(p.durationMs > 0);
  // As in the service, a longer request gets more turns.
  assert.equal(run(labelsOf('plain', `plain ${'x'.repeat(500)}`)).code, 0);
  assert.equal(JSON.parse(saved('a/T-2.p1.json').plan.intent).turns, '3');
});

test('run goes on where it stopped, and never takes a plan of another text for a saved one', () => {
  const labels = labelsOf('plain', 'asks', 'plain');
  assert.match(run(labels, '--dry-run').out, /3 to run now/);
  assert.equal(existsSync(join(dir, 'out')), false);
  assert.match(run(labels, '--limit', '1').out, /1 saved, 0 crashed, 2 left/);
  assert.match(run(labels, '--concurrency', '2').out, /1 saved already, 2 to run now/);
  assert.match(run(labels, '--passes', '2', '--dry-run').out, /3 saved already, 3 to run now/);
  // The last one given counts: another model, another CLI version.
  for (const other of [
    ['--model', 'n'],
    ['--claude', newer],
  ]) {
    assert.match(run(labels, ...other).out, /made with another text, model or CLI version/);
  }
  const other = join(dir, 'pack');
  cpSync(PACK, other, { recursive: true, filter: (f) => !/node_modules|\/dist/.test(f) });
  writeFileSync(join(other, 'kit/triage.md'), 'Another text.\n');
  const r = cli('run', [
    '--labels',
    labels,
    '--out',
    join(dir, 'out'),
    '--model',
    'm',
    '--arm',
    `a=${other}`,
    '--claude',
    claude,
  ]);
  assert.equal(r.code, 2);
  assert.match(r.out, /made with another text/);
});

test('a usage limit saves nothing for that step and starts no other', () => {
  const r = run(labelsOf('plain', 'limit', 'plain'), '--concurrency', '1');
  assert.equal(r.code, 3, r.out);
  assert.deepEqual(readdirSync(join(dir, 'out/a')), ['T-1.p1.json']);
});

test('a crash is not saved; a step the factory would fail is; a step that saw this machine stops all', () => {
  const r = run(labelsOf('crash', 'turns', 'assumes', 'prose', 'builtin'));
  assert.equal(r.code, 1);
  assert.match(r.out, /crash: no network/);
  const kept = ['T-2.p1.json', 'T-3.p1.json', 'T-4.p1.json', 'T-5.p1.json'];
  assert.deepEqual(readdirSync(join(dir, 'out/a')).sort(), kept);
  // The model wrote about a usage limit in both: no reason to stop.
  assert.deepEqual([saved('a/T-2.p1.json').outcome, saved('a/T-2.p1.json').reason], ['failed', 'max-turns']);
  assert.deepEqual([saved('a/T-4.p1.json').outcome, saved('a/T-4.p1.json').reason], ['failed', 'bad-output']);
  // This pack's text does not ask for assumptions, so a plan with them breaks its schema.
  assert.equal(saved('a/T-3.p1.json').reason, 'bad-assumptions');
  rmSync(join(dir, 'out'), { recursive: true });
  for (const [reply, why] of [
    ['server', /leak: my-notes/],
    ['tool', /leak: Bash/],
    ['plugin', /leak: my-plugin\n/],
    ['memory', /leak: \/home\/memory/],
    ['renamed', /leak: no plugins in the init event/],
    ['silent', /leak: no init event/],
  ]) {
    const leaked = run(labelsOf(reply, 'plain'), '--concurrency', '1').out;
    assert.match(leaked, why);
    assert.match(leaked, /stopped: leak/);
    assert.equal(existsSync(join(dir, 'out')), false);
  }
});

test('a step that hangs is ended and not saved, like a crash', async () => {
  const argv = [process.execPath, '-e', 'console.log("half"); setTimeout(() => {}, 60000)'];
  const call = await callClaude({ argv, env: {}, files: [], stdin: '' }, 500);
  assert.equal(call.timedOut, true);
  assert.deepEqual(readOutput(call.stdout, call), { stop: 'crash', why: 'no answer in time' });
});

test('run refuses a folder inside a repo, an unknown app and a bad arm', () => {
  const labels = labelsOf('plain');
  const inRepo = ['--labels', labels, '--out', here('out'), '--model', 'm', '--arm', `a=${PACK}`, '--claude', claude];
  assert.match(cli('run', inRepo).out, /inside a git repo/);
  assert.match(run(labels, '--only', 'nothing').out, /no request has the app/);
  assert.match(run(labels, '--arm', 'a=elsewhere').out, /each name once/);
  assert.match(cli('run', []).out, /missing --labels, --out, --model, --arm/);
});

test('an arm is offered assumptions and the explainer only when its text or pack brings them', async () => {
  const plain = await loadArm('a', PACK, null);
  assert.deepEqual([plain.assumptions, plain.explain], [false, false]);
  assert.ok(plain.schema.required.includes('risk'));
  assert.ok(!('assumptions' in plain.schema.properties) && !('explain' in plain.schema.properties));
  const other = join(dir, 'pack');
  cpSync(PACK, other, { recursive: true, filter: (f) => !/node_modules|\/dist/.test(f) });
  writeFileSync(join(other, 'kit/triage.md'), 'Put a guess in `assumptions`.\n');
  const both = await loadArm('b', other, VISUAL);
  assert.equal(both.schema.properties.assumptions.maxItems, 5);
  assert.ok('explain' in both.schema.properties);
  const r = cli('run', [
    ...['--labels', labelsOf('assumes', 'explains'), '--out', join(dir, 'out'), '--model', 'm'],
    ...['--arm', `b=${other}`, '--visual', VISUAL, '--claude', claude],
  ]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /b: assumptions offered, explainer offered/);
  assert.match(run(labelsOf('plain'), '--dry-run').out, /a: assumptions not offered, explainer not offered/);
  const [first, second] = saved('b/T-1.p1.json').plan.assumptions;
  assert.equal(first, 'The list has titles.');
  assert.ok(second.startsWith('Mail goes to ') && !second.includes('jo@example.com'), second);
  assert.equal('explain' in saved('b/T-2.p1.json').plan, false);
  assert.deepEqual(saved('b/T-2.p1.json').raw.explain, { version: 1 });
});

// ---- grading ----

const planOf = (questions, more = {}) => ({
  ...{ route: 'direct', title: 'T', intent: 'I', acceptance: ['A'], kind: 'small-feature', risk: 'low' },
  ...{ questions, ...more },
});
/** Both requests through `old` and `new`; `fresh` is what the new text made of the first one. */
function plansOf(fresh = planOf(['Which days are you closed? [Mondays]'])) {
  const p = (arm, request, plan) => ({ arm, request, pass: 1, fingerprint: arm + request, outcome: 'plan', plan });
  return [
    p('old', 'DEMO-1', planOf(['Readme? [Yes]', 'Which days?'])),
    p('old', 'DEMO-2', planOf(['Up or down? [By author]'])),
    p('new', 'DEMO-1', fresh),
    p('new', 'DEMO-2', planOf([])),
  ];
}
const good = (mark, suggestion = 'ok') => ({ mark, suggestion });

/** Grades as a careful grader gives them, whatever the shuffle did. */
function graded(plans, change = () => {}) {
  const made = gradeSheet(LABELS, plans);
  for (const [id, k] of Object.entries(made.key)) {
    const g = made.grades[id];
    if (k.arm === 'old' && k.request === 'DEMO-1') {
      g.questions = [good('needless-rule'), good('real', 'none')];
      g.real['DEMO-1.2'] = 2;
    } else if (k.arm === 'old') g.questions = [good('needless-default', 'wrong')];
    else if (k.request === 'DEMO-1') {
      g.questions = g.questions.map(() => good('real'));
      g.real['DEMO-1.2'] = g.questions.length;
    }
    for (const a of g.assumptions) a.mark = 'fine';
    change(g, k);
  }
  return { ...made, rows: () => countRows({ labels: LABELS, plans, ...made, policy: readPolicy(POLICY) }) };
}

test('the sheet is shuffled and never names the arm; the key does', () => {
  const plans = plansOf();
  const { sheet, key } = gradeSheet(LABELS, plans, () => 0);
  assert.notDeepEqual(
    Object.values(key).map((k) => k.arm + k.request),
    plans.map((p) => p.arm + p.request),
  );
  for (const p of sheet.plans) {
    assert.deepEqual(Object.keys(p), ['id', 'request', 'title', 'intent', 'acceptance', 'questions', 'assumptions']);
  }
  assert.equal(/"(old|new|arm|pass|fingerprint)"/.test(JSON.stringify(sheet)), false);
  assert.equal(sheet.requests['DEMO-2'].wrongDefaults[0].what, 'Sort by author');
});

test('count: the numbers per arm, and a text that passes', () => {
  const { rows } = graded(plansOf());
  const of = (arm, set) => rows().find((r) => r.arm === arm && r.set === set);
  const { requests: _, ...first } = of('old', 'write');
  assert.deepEqual(first, {
    ...{ arm: 'old', set: 'write', pass: 1, plans: 1, failed: 0 },
    ...{ needless: 1, kept: 1, real: 1, wrong: 0, badAdvice: 0, starts: 0 },
  });
  assert.equal(of('old', 'judge').badAdvice, 1);
  assert.equal(of('new', 'judge').starts, 1);
  assert.deepEqual(Object.values(verdict(rows(), LABELS, 'old', 'new')), [true, true, true, true]);
});

test('count: a lost real question, a wrong assumption and half a run never pass', () => {
  const lost = graded(plansOf(planOf([])));
  assert.deepEqual(Object.values(verdict(lost.rows(), LABELS, 'old', 'new')), [true, false, true, true]);
  const plan = planOf(['Which days?'], { assumptions: ['Closed on Mondays'] });
  const wrong = graded(plansOf(plan), (g) => {
    for (const a of g.assumptions) a.mark = 'always-ask';
  });
  assert.equal(verdict(wrong.rows(), LABELS, 'old', 'new')['no wrong assumption'], false);
  const half = graded(plansOf().filter((p) => p.request === 'DEMO-1'));
  assert.deepEqual(Object.values(verdict(half.rows(), LABELS, 'old', 'new')), [null, null, null, null]);
  // A base that asked nothing needless: nothing was halved.
  const quiet = plansOf().map((p) => (p.arm === 'old' && p.request === 'DEMO-2' ? { ...p, plan: planOf([]) } : p));
  const none = graded(quiet, (g, k) => {
    if (k.arm === 'old' && k.request === 'DEMO-2') g.questions = [];
  });
  assert.equal(verdict(none.rows(), LABELS, 'old', 'new')['needless questions at least halved'], null);
  const failed = plansOf().map((p, i) => (i === 3 ? { ...p, outcome: 'failed', reason: 'harness' } : p));
  assert.equal(verdict(graded(failed).rows(), LABELS, 'old', 'new')['needless questions at least halved'], null);
});

test('count: each set is held to the bar alone, and "starts by itself" may not go down', () => {
  const halved = 'needless questions at least halved';
  const starts = 'starts by itself not less often';
  // `change`: other plans by arm and request; `marks`: the grades that go with them.
  const result = (change, marks = {}, more = []) => {
    const plans = plansOf().map((p) => ({ ...p, plan: change[p.arm + p.request] ?? p.plan }));
    const made = graded([...plans, ...more], (g, k) => {
      const given = marks[k.arm + k.request];
      if (given) g.questions = given.map((m) => good(m));
    });
    return verdict(made.rows(), LABELS, 'old', 'new');
  };
  // 4 needless become 1, all of it in the set the text was written on.
  const uneven = result(
    { 'oldDEMO-1': planOf(['Readme?', 'Which days?', 'A?', 'B?']), 'newDEMO-2': planOf(['Up or down?']) },
    {
      'oldDEMO-1': ['needless-rule', 'real', 'needless-default', 'needless-default'],
      'newDEMO-2': ['needless-default'],
    },
  );
  assert.equal(uneven[halved], false);
  // One start in each arm, but the new one's is not in the set that judges.
  const login = planOf([], { intent: 'Change the login' });
  const moved = { 'oldDEMO-2': planOf([]), 'newDEMO-1': planOf([]), 'newDEMO-2': login };
  const none = { 'oldDEMO-2': [] };
  assert.equal(result(moved, none)[starts], false);
  // More passes of one arm: the two can't be compared, whichever way it points.
  const again = plansOf()
    .filter((p) => p.arm === 'new')
    .map((p) => ({ ...p, pass: 2 }));
  assert.equal(result(moved, none, again)[starts], null);
  assert.equal(result({}, {}, again)[starts], null);
});

test('count refuses grades that are missing, unknown or at odds with each other', () => {
  // `first`: changes the first question's grade; `real`: the number given for the real question.
  const refused = (why, { first = {}, real, none = false, stray }) =>
    assert.throws(
      graded(plansOf(), (g, k) => {
        if (k.arm !== 'old' || k.request !== 'DEMO-1') return;
        Object.assign(g.questions[0], first);
        if (real !== undefined) g.real['DEMO-1.2'] = real;
        if (none) g.questions = [];
        if (stray) g.real[stray] = 2;
      }).rows,
      why,
    );
  refused(/one grade for each question/, { none: true });
  refused(/question 1: mark/, { first: { mark: 'silly' } });
  refused(/question 1: mark/, { first: { mark: 'neutral' } });
  refused(/question 1: suggestion/, { first: { suggestion: '' } });
  refused(/DEMO-1.2: the number/, { real: null });
  refused(/question 1 asks it/, { real: 1 });
  // One key too many would make up for a lost question elsewhere.
  refused(/1.2: not a real question of this request/, { stray: '1.2' });
  const unknown = plansOf().map((p) => ({ ...p, request: 'DEMO-9' }));
  assert.throws(() => countRows({ labels: LABELS, plans: unknown, grades: {}, key: {} }), /DEMO-9 has no label/);
});

test('starts by itself: the accept rule decides, and an assumption always waits', () => {
  const policy = readPolicy(POLICY);
  const starts = (plan) => startsByItself(plan, LABELS.requests[0], policy);
  assert.equal(starts(planOf([])), true);
  assert.equal(starts(planOf(['Why?'])), false);
  assert.equal(starts(planOf([], { assumptions: ['x'] })), false);
  assert.equal(starts(planOf([], { intent: 'Change the login' })), false);
  assert.equal(starts(planOf([], { route: 'program' })), false);
  // "Never starts" for both arms would look like "not less often".
  for (const spec of ['{ autopilot: true }', '{ apps: { bakery: { reviews: optional } } }']) {
    const file = join(dir, 'policy.yaml');
    writeFileSync(file, `spec: ${spec}\n`);
    assert.throws(() => startsByItself(planOf([]), LABELS.requests[0], readPolicy(file)), /must list the app bakery/);
  }
});

test('all three commands, one after the other', () => {
  const out = join(dir, 'out');
  const labels = ['--labels', here('fixture/labels.json'), '--out', out];
  const arms = ['--model', 'm', '--arm', `old=${PACK}`, '--arm', `new=${PACK}`, '--claude', claude];
  assert.equal(cli('run', [...labels, ...arms]).code, 0);
  assert.equal(savedPlans(out).length, 4);
  const sheet = join(dir, 'sheet');
  assert.match(cli('grade-sheet', [...labels, '--to', sheet]).out, /4 plans to grade/);
  assert.match(cli('grade-sheet', [...labels, '--to', sheet]).out, /orphan/);
  const count = () => cli('count', [...labels, '--sheet', sheet, '--policy', POLICY, '--base', 'old']);
  assert.match(count().out, /grades to fix/);
  const grades = JSON.parse(readFileSync(join(sheet, 'grades.json'), 'utf8'));
  for (const g of Object.values(grades)) {
    if (g.questions.length === 0) continue;
    g.questions = [good('needless-rule'), good('real')];
    g.real['DEMO-1.2'] = 2;
  }
  writeFileSync(join(sheet, 'grades.json'), JSON.stringify(grades));
  const r = count();
  assert.equal(r.code, 1);
  assert.match(r.out, /FAIL: needless questions at least halved/);
  assert.match(r.out, /pass: every real question kept in every pass/);
  // The base arm alone: its numbers, and no verdict.
  rmSync(join(out, 'new'), { recursive: true });
  const alone = count();
  assert.equal(alone.code, 4);
  assert.match(alone.out, /write +1 +old +1 +0 +1 +1\/1/);
});
