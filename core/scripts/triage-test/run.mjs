// `run`: every request through every arm, pass by pass. One file per plan, so it resumes where it
// stopped. Nothing but the model decides a plan: the requests come as they are in the label file.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { TRIAGE_BUDGET_MS } from '../../packages/service/dist/intake/triage.js';
import { fingerprint, launchOf, readOutput } from './launch.mjs';

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** Whole or not at all: a stopped run never leaves half a plan behind. */
export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** Requests and plans are private: they never go into a repo. */
export function outsideGit(dir) {
  for (let d = resolve(dir); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) throw new Error(`${dir} is inside a git repo: use a folder outside every repo`);
    if (d === dirname(d)) return resolve(dir);
  }
}

export const planFile = (out, p) => join(out, p.arm, `${p.request}.p${p.pass}.json`);

/** The requests asked for: `only` names apps or sets. */
export function pick(requests, only) {
  const want = only ? only.split(',') : null;
  const hit = requests.filter((r) => want === null || want.includes(r.app) || want.includes(r.set));
  if (hit.length === 0) throw new Error(`no request has the app or set ${only}`);
  return hit;
}

/** The steps still to run, in an order that keeps the arms level if it stops half way. */
export function todo({ requests, arms, passes, out, claude, model }) {
  const steps = [];
  for (let pass = 1; pass <= passes; pass++) {
    for (const request of requests) {
      for (const arm of arms) {
        const step = { arm, request, pass, fingerprint: fingerprint(arm, request.text, { claude, model }) };
        step.file = planFile(out, { arm: arm.name, request: request.key, pass });
        if (!existsSync(step.file)) steps.push(step);
        else if (readJson(step.file).fingerprint !== step.fingerprint) {
          throw new Error(
            `${step.file} was made with another text, model or CLI version: use a new arm name or folder, or --claude`,
          );
        }
      }
    }
  }
  return steps;
}

/** Runs the CLI once, in an empty folder of its own that is gone afterwards. */
export function callClaude(launch, budgetMs = TRIAGE_BUDGET_MS) {
  const root = mkdtempSync(join(tmpdir(), 'triage-test-'));
  const cwd = join(root, 'work');
  mkdirSync(cwd);
  mkdirSync(join(root, 'harness'));
  for (const f of launch.files) writeFileSync(join(root, 'harness', f.pathRel), f.content, { mode: f.mode });
  return new Promise((done) => {
    const started = Date.now();
    const child = spawn(launch.argv[0], launch.argv.slice(1), { cwd, env: launch.env });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, budgetMs);
    const end = (extra = '') => {
      clearTimeout(timer);
      rmSync(root, { recursive: true, force: true });
      done({ stdout: stdout || stderr + extra, timedOut, durationMs: Date.now() - started });
    };
    child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    child.stdin.on('error', () => {}); // it ended before it read its input: `close` tells
    child.on('error', (e) => end(e.message));
    child.on('close', () => end());
    child.stdin.end(launch.stdin);
  });
}

/** Crashes in a row before it gives up: something is wrong with the machine, not with a plan. */
const CRASHES_MAX = 3;

/**
 * Runs `steps`, `concurrency` at a time. A usage limit starts nothing more and lets the running
 * steps end. Returns `{ saved, crashed, stopped }` (`stopped`: why it ended early, or null).
 */
export async function runSteps(steps, { claude, model, concurrency, log }) {
  const queue = [...steps];
  const sum = { saved: 0, crashed: 0, stopped: null };
  let inRow = 0;
  const worker = async () => {
    while (sum.stopped === null) {
      const s = queue.shift();
      if (!s) return;
      const at = new Date().toISOString();
      const call = await callClaude(launchOf(s.arm, s.request.text, { claude, model }));
      const read = readOutput(call.stdout, { arm: s.arm, timedOut: call.timedOut });
      const name = `${s.arm.name} ${s.request.key} pass ${s.pass}`;
      if (read.stop) {
        log(`${name}: not saved, ${read.stop}: ${read.why}`);
        if (read.stop === 'crash') sum.crashed++;
        if (read.stop !== 'crash' || ++inRow >= CRASHES_MAX) sum.stopped ??= read.stop;
        continue;
      }
      inRow = 0;
      const id = { arm: s.arm.name, request: s.request.key, pass: s.pass, fingerprint: s.fingerprint };
      writeJson(s.file, { ...id, model, version: claude.version, at, durationMs: call.durationMs, ...read });
      sum.saved++;
      const cost = read.costUsd === null ? 'no cost given' : `$${read.costUsd.toFixed(3)}`;
      const what = read.plan ? `${read.plan.questions.length} questions` : `failed (${read.reason})`;
      log(`${name}: ${what}, ${(call.durationMs / 1000).toFixed(0)} s, ${cost}`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return sum;
}
