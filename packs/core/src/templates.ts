// The pack lint over `templates/ci/**` (v0.5 3.4, 3.5): the CI job templates an owner copies into
// an app repo. They are outside `PACK_READ_PATHS`, so `loadPack` and `loadCorePack` read none of
// them and the service never runs them; this lint is their only check in the pack. It holds the
// properties the factory relies on when it reads the jobs' statuses:
// - exactly the listed files, plain files, bounded, no hidden text or control characters;
// - each workflow runs on every pull request (no path or branch filter, never
//   `pull_request_target`), with read-only permissions, actions pinned by full commit SHA, no
//   checkout credentials kept, no secrets, no `${{ }}` inside a script, and a job whose name is
//   the status the service reads (any other job is one it `needs`: review F2);
// - the Node scripts import Node built-ins only;
// - every tool is pinned: npm versions exact and locked, `ratchet.json` naming the same
//   versions, the Python requirements pinned by version and hash.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  RATCHET_TOOL_PACKAGES,
  TEMPLATE_FILE_MAX_BYTES,
  TEMPLATE_FILES,
  TEMPLATE_RATCHET_CONFIG,
  TEMPLATE_REQUIREMENTS,
  TEMPLATE_SCRIPTS,
  TEMPLATE_TOOLS_LOCK,
  TEMPLATE_TOOLS_MANIFEST,
  TEMPLATE_WORKFLOWS,
  TEMPLATES_DIR,
} from './layout.js';
import type { PackProblem } from './problems.js';
import { checkScriptText } from './text-rules.js';

const PINNED_ACTION = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

class Checker {
  readonly problems: PackProblem[] = [];
  constructor(readonly root: string) {}
  add(file: string, rule: PackProblem['rule'], message: string, line = 0): void {
    this.problems.push({ file, line, rule, message });
  }
  read(file: string): string | null {
    try {
      return readFileSync(join(this.root, file), 'utf8');
    } catch {
      return null;
    }
  }
  json(file: string): unknown {
    const text = this.read(file);
    if (text === null) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      this.add(file, 'template-pins', 'not valid JSON');
      return undefined;
    }
  }
}

/** Exactly `TEMPLATE_FILES` under `templates/`, each a plain, bounded file with clean text. */
function checkFiles(c: Checker): void {
  const seen = new Set<string>();
  const walk = (rel: string): void => {
    let names: string[];
    try {
      names = readdirSync(join(c.root, rel)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const path = `${rel}/${name}`;
      const stat = lstatSync(join(c.root, path));
      if (stat.isSymbolicLink()) c.add(path, 'unknown-file', 'a symlink; a template is a plain file');
      else if (stat.isDirectory()) walk(path);
      else if (!stat.isFile()) c.add(path, 'unknown-file', 'not a plain file');
      else if (!(path in TEMPLATE_FILES)) c.add(path, 'unknown-file', 'not a template of the core pack; remove it');
      else {
        seen.add(path);
        if (stat.size > TEMPLATE_FILE_MAX_BYTES)
          c.add(path, 'too-large', `larger than ${TEMPLATE_FILE_MAX_BYTES} bytes`);
        else {
          // Size is bounded above; the text rules are a script's (a template is never prompt text).
          c.problems.push(...checkScriptText(path, c.read(path) ?? '').filter((p) => p.rule !== 'too-large'));
        }
      }
    }
  };
  walk(TEMPLATES_DIR);
  for (const file of Object.keys(TEMPLATE_FILES)) {
    if (!seen.has(file)) c.add(file, 'missing-file', 'the template is missing');
  }
}

function checkWorkflow(c: Checker, status: string, file: string): void {
  const text = c.read(file);
  if (text === null) return;
  const bad = (message: string, line = 0) => c.add(file, 'template-workflow', message, line);
  let wf: unknown;
  try {
    wf = parse(text, { strict: true, uniqueKeys: true });
  } catch (e) {
    bad(`not valid YAML: ${(e as Error).message.split('\n')[0]}`);
    return;
  }
  if (!isRecord(wf)) {
    bad('not a workflow');
    return;
  }
  // `on` reads as the key `on`, or as `true` under YAML 1.1; the parser here is YAML 1.2.
  const on = wf.on;
  if (!isRecord(on) || Object.keys(on).join(',') !== 'pull_request') {
    bad('must run on `pull_request` only (never `pull_request_target`)');
  } else if (on.pull_request !== null && !(isRecord(on.pull_request) && Object.keys(on.pull_request).length === 0)) {
    bad('`pull_request` takes no filter: the job runs on every pull request and always reports');
  }
  if (!isRecord(wf.permissions) || JSON.stringify(wf.permissions) !== '{"contents":"read"}') {
    bad('permissions must be exactly `contents: read`');
  }
  const jobs = isRecord(wf.jobs) ? wf.jobs : {};
  const job = jobs[status];
  if (!isRecord(job) || job.name !== status) {
    bad(`must have a job \`${status}\` named \`${status}\`: the status the service reads`);
  }
  // v0.5 review F2: a job that runs head code (diff-coverage's tests) is a job of its own, which
  // the status job `needs`; nothing else may share the workflow, and no other job takes the name.
  const needs = isRecord(job) ? (typeof job.needs === 'string' ? [job.needs] : job.needs) : undefined;
  const needed = Array.isArray(needs) ? needs.filter((n): n is string => typeof n === 'string') : [];
  for (const [id, other] of Object.entries(jobs)) {
    if (id === status) continue;
    if (!needed.includes(id)) bad(`job \`${id}\` must be one the \`${status}\` job needs`);
    if (isRecord(other) && (other.name === status || other.name === undefined)) {
      bad(`job \`${id}\` needs a name other than \`${status}\``);
    }
  }
  for (const [id, j] of Object.entries(jobs)) {
    if (isRecord(j) && 'if' in j) bad(`job \`${id}\` has an \`if\`: the workflow always runs and reports`);
  }
  const steps = Object.values(jobs).flatMap((j) => (isRecord(j) && Array.isArray(j.steps) ? j.steps : []));
  for (const step of steps) {
    if (!isRecord(step)) continue;
    if (typeof step.uses === 'string') {
      if (!PINNED_ACTION.test(step.uses)) bad(`\`${step.uses}\` must be pinned by a full commit SHA`);
      const withs = isRecord(step.with) ? step.with : {};
      if (step.uses.startsWith('actions/checkout@') && withs['persist-credentials'] !== false) {
        bad('checkout must set `persist-credentials: false`');
      }
    }
    if (typeof step.run === 'string' && step.run.includes('${{')) {
      bad(`step "${String(step.name ?? '')}" puts an expression in its script; pass it through \`env\``);
    }
    if ('continue-on-error' in step || 'if' in step) {
      bad(`step "${String(step.name ?? step.uses ?? '')}" may not be skipped or allowed to fail`);
    }
  }
  text.split('\n').forEach((l, i) => {
    if (/\$\{\{\s*secrets\./.test(l)) bad('reads a secret; the job needs none', i + 1);
  });
}

/** Node built-ins only: the scripts run in a job that installs nothing for them. */
function checkScript(c: Checker, file: string): void {
  const text = c.read(file);
  if (text === null) return;
  text.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(/\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      if (!(m[1] as string).startsWith('node:')) {
        c.add(file, 'template-script', `imports "${m[1]}"; only node: built-ins`, i + 1);
      }
    }
    if (/\brequire\s*\(/.test(l))
      c.add(file, 'template-script', 'uses require; ES modules and node: built-ins only', i + 1);
  });
}

function checkPins(c: Checker): void {
  const pins = (message: string, file: string) => c.add(file, 'template-pins', message);
  const manifest = c.json(TEMPLATE_TOOLS_MANIFEST);
  const deps = isRecord(manifest) && isRecord(manifest.dependencies) ? manifest.dependencies : null;
  if (manifest !== undefined && deps === null)
    pins('must list the tools under `dependencies`', TEMPLATE_TOOLS_MANIFEST);
  for (const [name, v] of Object.entries(deps ?? {})) {
    if (typeof v !== 'string' || !EXACT_VERSION.test(v))
      pins(`${name} must be an exact version`, TEMPLATE_TOOLS_MANIFEST);
  }
  if (isRecord(manifest) && ('scripts' in manifest || 'devDependencies' in manifest)) {
    pins('holds tools only: no scripts, no devDependencies', TEMPLATE_TOOLS_MANIFEST);
  }

  const lock = c.json(TEMPLATE_TOOLS_LOCK);
  const lockPackages = isRecord(lock) && isRecord(lock.packages) ? lock.packages : null;
  if (lock !== undefined && (lockPackages === null || !isRecord(lock) || lock.lockfileVersion !== 3)) {
    pins('must be an npm lockfile, version 3', TEMPLATE_TOOLS_LOCK);
  }
  for (const [name, v] of Object.entries(deps ?? {})) {
    const entry = lockPackages?.[`node_modules/${name}`];
    if (!isRecord(entry) || entry.version !== v || typeof entry.integrity !== 'string') {
      pins(`${name}@${String(v)} is not locked with an integrity hash`, TEMPLATE_TOOLS_LOCK);
    }
  }
  for (const [path, entry] of Object.entries(lockPackages ?? {})) {
    if (path === '' || !isRecord(entry) || entry.link === true) continue;
    if (typeof entry.integrity !== 'string' || typeof entry.resolved !== 'string') {
      pins(`${path} has no integrity hash`, TEMPLATE_TOOLS_LOCK);
    }
  }

  const ratchet = c.json(TEMPLATE_RATCHET_CONFIG);
  const tools = isRecord(ratchet) && Array.isArray(ratchet.tools) ? ratchet.tools : [];
  for (const t of tools) {
    if (!isRecord(t) || typeof t.id !== 'string') continue;
    const pkg = RATCHET_TOOL_PACKAGES[t.id];
    if (pkg === undefined) continue;
    if (t.version === undefined || t.version !== deps?.[pkg]) {
      pins(`tool ${t.id} must pin the version tools/package.json installs (${pkg})`, TEMPLATE_RATCHET_CONFIG);
    }
  }

  const req = c.read(TEMPLATE_REQUIREMENTS);
  if (req !== null) {
    const logical = req
      .replace(/\\\n/g, ' ')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#'));
    if (logical.length === 0) pins('lists no requirement', TEMPLATE_REQUIREMENTS);
    for (const l of logical) {
      if (!/^[A-Za-z0-9._-]+==[0-9][0-9A-Za-z.+!-]*\s/.test(`${l} `) || !/--hash=sha256:[0-9a-f]{64}/.test(l)) {
        pins(`"${l.split(/\s/)[0]}" must be pinned with == and a sha256 hash`, TEMPLATE_REQUIREMENTS);
      }
    }
  }
}

/** The lint over `templates/`. An empty list means the templates pass. */
export function checkTemplates(root: string): PackProblem[] {
  const c = new Checker(root);
  checkFiles(c);
  for (const [status, file] of Object.entries(TEMPLATE_WORKFLOWS)) checkWorkflow(c, status, file);
  for (const file of TEMPLATE_SCRIPTS) checkScript(c, file);
  checkPins(c);
  return c.problems;
}
