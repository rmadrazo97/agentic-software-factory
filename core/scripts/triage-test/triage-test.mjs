#!/usr/bin/env node
// The planning test: saved requests through the planning step alone, with one or more planning
// texts, then blind grades and a count. It calls the model on the sign-in of this machine.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { countRows, gradeSheet, readPolicy, savedPlans, table, verdict, writeSheet } from './grade.mjs';
import { findClaude, loadArm } from './launch.mjs';
import { outsideGit, pick, readJson, runSteps, todo } from './run.mjs';

const USAGE = `triage-test run --labels <file> --out <folder> --model <id> --arm <name>=<pack folder> [--arm ...]
    [--visual <pack folder>] [--passes 1] [--concurrency 2] [--only <app or set>,...] [--limit <plans>]
    [--claude <path>] [--dry-run]
  --visual: the visual pack, when the apps have its explain skill attached
  --claude: the version the factory pins, if it is installed (each version brings its own prompt)
  Run it again to go on where it stopped. A step the factory would fail is a result and is kept:
  delete its file to run it again. A crash or a step without an answer in time is not kept.
  Exit 3: a usage limit stopped it.
triage-test grade-sheet --labels <file> --out <folder> --to <folder>
  Graders get sheet.json and fill in grades.json. They do not get key.json.
triage-test count --labels <file> --out <folder> --sheet <folder> --policy <policy.yaml> --base <arm>
  --policy: must list every app of the requests with its triggers
  Exit 1: an arm did not pass. Exit 4: something is not measured: not everything was run, or the
  base asked no needless question in one of the sets. The base arm alone gives its numbers, exit 4.`;

const text = { type: 'string' };
const OPTIONS = {
  run: {
    labels: text,
    out: text,
    model: text,
    arm: { type: 'string', multiple: true },
    visual: text,
    passes: { type: 'string', default: '1' },
    concurrency: { type: 'string', default: '2' },
    only: text,
    limit: text,
    claude: text,
    'dry-run': { type: 'boolean', default: false },
  },
  'grade-sheet': { labels: text, out: text, to: text },
  count: { labels: text, out: text, sheet: text, policy: text, base: text },
};
const OPTIONAL = ['visual', 'only', 'limit', 'claude'];

function atLeastOne(name, value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number from 1`);
  return n;
}

async function run(o) {
  const passes = atLeastOne('passes', o.passes);
  const concurrency = atLeastOne('concurrency', o.concurrency);
  const limit = o.limit === undefined ? Number.POSITIVE_INFINITY : atLeastOne('limit', o.limit);
  const out = outsideGit(o.out);
  const arms = [];
  for (const given of o.arm) {
    const [, name, dir] = /^([a-z0-9][a-z0-9-]*)=(.+)$/.exec(given) ?? [];
    if (!name || arms.some((a) => a.name === name))
      throw new Error(`--arm ${given}: use <name>=<folder>, each name once`);
    arms.push(await loadArm(name, resolve(dir), o.visual ? resolve(o.visual) : null));
  }
  // Seen before the first call: what an arm is offered decides what its plans can hold.
  for (const a of arms)
    console.log(
      `${a.name}: assumptions ${a.assumptions ? 'offered' : 'not offered'}, explainer ${a.explain ? 'offered' : 'not offered'}`,
    );
  const requests = pick(readJson(o.labels).requests, o.only);
  const cli = { claude: findClaude(o.claude), model: o.model };
  const all = todo({ requests, arms, passes, out, ...cli });
  const steps = all.slice(0, limit);
  const total = requests.length * arms.length * passes;
  console.log(`${total} plans asked for, ${total - all.length} saved already, ${steps.length} to run now`);
  if (o['dry-run']) {
    for (const s of steps) console.log(`${s.arm.name} ${s.request.key} pass ${s.pass}`);
    return 0;
  }
  if (steps.length === 0) return 0;
  const sum = await runSteps(steps, { ...cli, concurrency, log: console.log });
  const left = all.length - sum.saved;
  console.log(
    `${sum.saved} saved, ${sum.crashed} crashed, ${left} left${sum.stopped ? `; stopped: ${sum.stopped}` : ''}`,
  );
  return sum.stopped === 'limit' ? 3 : sum.stopped || sum.crashed > 0 ? 1 : 0;
}

function sheet(o) {
  const made = gradeSheet(readJson(o.labels), savedPlans(o.out));
  writeSheet(outsideGit(o.to), made);
  console.log(`${made.sheet.plans.length} plans to grade in ${o.to}`);
  return 0;
}

function count(o) {
  const labels = readJson(o.labels);
  const [grades, key] = ['grades.json', 'key.json'].map((f) => readJson(resolve(o.sheet, f)));
  const rows = countRows({ labels, plans: savedPlans(o.out), grades, key, policy: readPolicy(o.policy) });
  console.log(table(rows));
  const arms = [...new Set(rows.map((r) => r.arm))];
  if (!arms.includes(o.base)) throw new Error(`no plans of the arm ${o.base}`);
  const results = arms
    .filter((a) => a !== o.base)
    .flatMap((arm) => {
      const checks = Object.entries(verdict(rows, labels, o.base, arm));
      const word = (ok) => (ok === null ? 'not measured' : ok ? 'pass' : 'FAIL');
      console.log(`\n${arm} against ${o.base}`);
      for (const [what, ok] of checks) console.log(`  ${word(ok)}: ${what}`);
      return checks.map(([, ok]) => ok);
    });
  return results.includes(false) ? 1 : results.length === 0 || results.includes(null) ? 4 : 0;
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(OPTIONS, command ?? '')) throw new Error(USAGE);
  const { values } = parseArgs({ args, options: OPTIONS[command], strict: true });
  const missing = Object.keys(OPTIONS[command]).filter((k) => values[k] === undefined && !OPTIONAL.includes(k));
  if (missing.length > 0) throw new Error(`missing --${missing.join(', --')}\n\n${USAGE}`);
  process.exitCode = await { run, 'grade-sheet': sheet, count }[command](values);
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
