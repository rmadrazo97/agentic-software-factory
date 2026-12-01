// The security pack's lint: every shipped file, every rule. Run by `lint:pack` and by the tests.
// The service never runs this: like any pack, it is read as files by `loadPack` (spec), which
// executes nothing from the tree. This lint is how a change to the pack is held to SEC's rules
// before it is tagged.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_WATCH_ALERT_FIELDS } from '@asf/api';
import { SCRIPT_MONITOR_ALERT_FIELDS } from '@asf/script-monitor';
import { InventoryError, parseInventory } from '@asf/script-monitor/sensor';
import { parse } from 'yaml';
import { isRecord, splitFrontmatter } from './frontmatter.js';
import { readGoldens } from './golden.js';
import {
  AGENT_CARD_MAX_LINES,
  AGENT_TOOLS,
  AGENTS,
  agentFile,
  LOG_RULES_PATH,
  PACK_MANIFEST,
  PACK_NAME,
  PACK_TOP_LEVEL,
  SKILLS,
  skillFile,
  TEMPLATE_FILES,
} from './layout.js';
import { readLogGoldens } from './log-golden.js';
import type { PackProblem } from './problems.js';
import { checkText } from './text-rules.js';

type Add = (file: string, line: number, rule: PackProblem['rule'], message: string) => void;

/** Keys that would switch something on from inside a pack (inv-X-3): refused anywhere in pack YAML. */
const SWITCH_KEYS = [
  'triggers',
  'trigger',
  'schedule',
  'schedules',
  'routes',
  'route',
  'hooks',
  'lanes',
  'policies',
  'model',
];

const CARD_SECTIONS = ['## Who you are', '## What you deliver', '## What you never do', '## When to stop'];

/** Phrases the triage skill must keep, so the goldens' table and the text cannot drift apart. */
const TRIAGE_MUST_HOLD = [
  'script:<script>#<new_hash>',
  '"kind": "alert"',
  'by more than 10% either way',
  '10% or less either way',
  '`private: true`',
  '`private: false`',
  'judged benign by a', // "judged benign by a model, not reviewed" (line-wrapped in the skill)
  'propose no change at all',
  'never get the script',
  `Script <script> may be compromised`,
  `Script <script> changed: owner to review`,
];

/** Phrases the log triage skill must keep, so its fixed rules and the goldens' checks cannot drift. */
const LOG_TRIAGE_MUST_HOLD = [
  'log:<app>#<rule>',
  '"kind": "alert"',
  '`private: true`',
  '`private: false`',
  'judged benign by a', // "judged benign by a model, not reviewed" (line-wrapped in the skill)
  'You never read a log',
  'cannot make an alert benign',
  'has no entry whose `id` equals `rule`',
  'Never copy the runbook',
  'Possible attack: log rule <rule>',
  'Log rule <rule>: owner to review',
  'a guess from the alert',
  LOG_RULES_PATH,
];

function read(root: string, rel: string, add: Add): string | null {
  const p = join(root, rel);
  if (!existsSync(p)) {
    add(rel, 0, 'missing-file', 'the pack file is missing');
    return null;
  }
  return readFileSync(p, 'utf8');
}

function listFiles(root: string, rel: string): string[] {
  const p = join(root, rel);
  if (!existsSync(p)) return [];
  const out: string[] = [];
  for (const name of readdirSync(p).sort()) {
    const child = `${rel}/${name}`;
    if (statSync(join(p, name)).isDirectory()) out.push(...listFiles(root, child));
    else out.push(child);
  }
  return out;
}

function checkLayout(root: string, add: Add): void {
  for (const name of readdirSync(root).sort()) {
    if (name === 'policies') {
      add(
        name,
        0,
        'switch-in-pack',
        'the security pack ships no policy: a lane, trigger or route is human-merged config',
      );
    } else if (!(PACK_TOP_LEVEL as readonly string[]).includes(name)) {
      add(name, 0, 'unknown-file', 'not part of the pack layout');
    }
  }
  const allowed = new Set<string>([
    ...AGENTS.map(agentFile),
    ...SKILLS.map(skillFile),
    ...Object.values(TEMPLATE_FILES),
  ]);
  for (const f of [...listFiles(root, 'agents'), ...listFiles(root, 'skills'), ...listFiles(root, 'templates')]) {
    if (!allowed.has(f)) add(f, 0, 'unknown-file', 'not part of the pack layout');
  }
}

function findSwitchKeys(v: unknown, path: string[] = []): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => findSwitchKeys(x, [...path, String(i)]));
  if (!isRecord(v)) return [];
  return Object.entries(v).flatMap(([k, x]) =>
    SWITCH_KEYS.includes(k) ? [[...path, k].join('.')] : findSwitchKeys(x, [...path, k]),
  );
}

function checkManifest(root: string, add: Add): void {
  const text = read(root, PACK_MANIFEST, add);
  if (text === null) return;
  let v: unknown;
  try {
    v = parse(text, { strict: true, uniqueKeys: true });
  } catch {
    add(PACK_MANIFEST, 1, 'pack-manifest', 'not valid YAML');
    return;
  }
  for (const k of findSwitchKeys(v)) add(PACK_MANIFEST, 0, 'switch-in-pack', `${k}: a pack cannot switch anything on`);
  if (
    !isRecord(v) ||
    v.apiVersion !== 'asf.dev/v1alpha1' ||
    v.kind !== 'Pack' ||
    !isRecord(v.metadata) ||
    v.metadata.name !== PACK_NAME ||
    !isRecord(v.spec) ||
    typeof v.spec.description !== 'string' ||
    Object.keys(v.spec).sort().join(',') !== 'description,requires'
  ) {
    add(PACK_MANIFEST, 1, 'pack-manifest', `a Pack named ${PACK_NAME} with spec.description and spec.requires only`);
  }
}

function checkAgent(root: string, name: (typeof AGENTS)[number], add: Add): void {
  const file = agentFile(name);
  const text = read(root, file, add);
  if (text === null) return;
  const fm = splitFrontmatter(text);
  if (!fm.ok) {
    add(file, fm.line, 'frontmatter', fm.message);
    return;
  }
  const d = fm.value.data;
  for (const k of findSwitchKeys(d)) add(file, 0, 'switch-in-pack', `${k}: an agent card cannot switch anything on`);
  if (
    !isRecord(d) ||
    d.apiVersion !== 'asf.dev/v1alpha1' ||
    d.kind !== 'Agent' ||
    !isRecord(d.metadata) ||
    !isRecord(d.spec) ||
    typeof d.spec.description !== 'string'
  ) {
    add(file, 1, 'frontmatter', 'an Agent with metadata.name, spec.description and spec.tools');
    return;
  }
  if (d.metadata.name !== name) add(file, 1, 'name-mismatch', `metadata.name must be ${name}`);
  const extra = Object.keys(d.spec).filter((k) => k !== 'description' && k !== 'tools');
  if (extra.length > 0) add(file, 1, 'frontmatter', `spec holds only description and tools, not ${extra.join(', ')}`);
  const tools = d.spec.tools;
  if (!Array.isArray(tools) || tools.join(',') !== AGENT_TOOLS.join(',')) {
    add(file, 1, 'agent-tools', `tools must be exactly [${AGENT_TOOLS.join(', ')}]`);
  }
  const body = fm.value.body.trim();
  if (body.split('\n').length > AGENT_CARD_MAX_LINES)
    add(file, 0, 'card-lines', `more than ${AGENT_CARD_MAX_LINES} lines`);
  for (const s of CARD_SECTIONS) if (!body.includes(`\n${s}\n`)) add(file, 0, 'card-sections', `no "${s}" section`);
  problemsOf(checkText(file, fm.value.body, fm.value.bodyLine), add);
}

function checkSkill(root: string, name: (typeof SKILLS)[number], add: Add): string | null {
  const file = skillFile(name);
  const text = read(root, file, add);
  if (text === null) return null;
  const fm = splitFrontmatter(text);
  if (!fm.ok) {
    add(file, fm.line, 'frontmatter', fm.message);
    return null;
  }
  const d = fm.value.data;
  if (!isRecord(d) || Object.keys(d).sort().join(',') !== 'description,name' || typeof d.description !== 'string') {
    add(file, 1, 'frontmatter', 'the frontmatter must hold exactly name and description');
    return null;
  }
  if (d.name !== name) add(file, 2, 'name-mismatch', `name must equal the folder name ${name}`);
  if (d.description.trim() === '' || d.description.length > 1024) add(file, 3, 'frontmatter', 'one short description');
  problemsOf(checkText(file, `${d.description}`, 3), add);
  problemsOf(checkText(file, fm.value.body, fm.value.bodyLine), add);
  return fm.value.body;
}

function problemsOf(ps: PackProblem[], add: Add): void {
  for (const p of ps) add(p.file, p.line, p.rule, p.message);
}

function checkDrift(triage: string | null, scan: string | null, logTriage: string | null, add: Add): void {
  if (logTriage !== null) {
    const flat = logTriage.replace(/\s*\n\s*/g, ' ');
    for (const phrase of LOG_TRIAGE_MUST_HOLD) {
      if (!flat.includes(phrase)) add(skillFile('log-triage'), 0, 'skill-drift', `must keep "${phrase}"`);
    }
    for (const field of Object.keys(LOG_WATCH_ALERT_FIELDS)) {
      if (!logTriage.includes(`\`${field}\``))
        add(skillFile('log-triage'), 0, 'skill-drift', `must name the field \`${field}\``);
    }
  }
  if (triage !== null) {
    const flat = triage.replace(/\s*\n\s*/g, ' ');
    for (const phrase of TRIAGE_MUST_HOLD) {
      if (!flat.includes(phrase)) add(skillFile('script-triage'), 0, 'skill-drift', `must keep "${phrase}"`);
    }
    for (const field of Object.keys(SCRIPT_MONITOR_ALERT_FIELDS)) {
      if (!triage.includes(`\`${field}\``))
        add(skillFile('script-triage'), 0, 'skill-drift', `must name the field \`${field}\``);
    }
  }
  if (scan !== null && !scan.includes('always `private: true`')) {
    add(skillFile('scan'), 0, 'skill-drift', 'a scan raise is always `private: true`');
  }
}

// ---- the sensor template ----

/** The expression the checkout must use (built in parts: it is workflow syntax, not a template). */
const DEFAULT_BRANCH_EXPR = ['$', '{{ github.event.repository.default_branch }}'].join('');
const PINNED_USES = /^actions\/(checkout|setup-node)@[0-9a-f]{40}$/;

function checkWorkflow(root: string, add: Add): void {
  const file = TEMPLATE_FILES.workflow;
  const text = read(root, file, add);
  if (text === null) return;
  let w: unknown;
  try {
    w = parse(text, { strict: true, uniqueKeys: true });
  } catch {
    add(file, 0, 'template-workflow', 'not valid YAML');
    return;
  }
  const bad = (m: string) => add(file, 0, 'template-workflow', m);
  if (!isRecord(w)) {
    bad('not a workflow');
    return;
  }
  const on = w.on;
  if (!isRecord(on) || Object.keys(on).sort().join(',') !== 'schedule,workflow_dispatch') {
    bad('runs on schedule and workflow_dispatch only (never on pull requests or pushes)');
  }
  const perms = w.permissions;
  if (
    !isRecord(perms) ||
    Object.keys(perms).sort().join(',') !== 'contents,issues,pull-requests' ||
    Object.values(perms).some((v) => v !== 'write')
  ) {
    bad('permissions: contents, pull-requests and issues of this repo, nothing else');
  }
  if (!isRecord(w.jobs) || Object.keys(w.jobs).length !== 1) {
    bad('one job');
    return;
  }
  const job = Object.values(w.jobs)[0];
  if (!isRecord(job)) {
    bad('one job');
    return;
  }
  if (job.permissions !== undefined) bad('no job-level permissions');
  if (typeof job['runs-on'] !== 'string' || /self-hosted/.test(job['runs-on'])) bad('a hosted runner');
  if (typeof job['timeout-minutes'] !== 'number' || job['timeout-minutes'] > 30) bad('timeout-minutes at most 30');
  const steps = Array.isArray(job.steps) ? job.steps : [];
  for (const s of steps) {
    if (!isRecord(s)) continue;
    if (s.uses !== undefined && (typeof s.uses !== 'string' || !PINNED_USES.test(s.uses))) {
      bad(`uses ${String(s.uses)}: first-party actions only, pinned by commit`);
    }
    if (typeof s.uses === 'string' && s.uses.startsWith('actions/checkout@')) {
      if (!isRecord(s.with) || s.with['persist-credentials'] !== false) bad('checkout with persist-credentials: false');
      if (!isRecord(s.with) || s.with.ref !== DEFAULT_BRANCH_EXPR) {
        bad('checkout the default branch: the inventory and baselines are read from the protected branch');
      }
    }
  }
  const runs = steps.filter((s) => isRecord(s) && typeof s.run === 'string').map((s) => (s as { run: string }).run);
  if (runs.join('\n').trim() !== 'node .github/script-monitor/monitor.mjs')
    bad('one run step: node .github/script-monitor/monitor.mjs');
  const secrets = [...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
  if (secrets.some((s) => s !== 'ASF_ALERT_SECRET')) bad('the one secret is ASF_ALERT_SECRET');
  if (/pull_request_target|\bnpm\b|\bnpx\b|curl|wget/.test(text.replace(/^\s*#.*$/gm, ''))) {
    bad('no install, download or pull-request trigger');
  }
}

function checkInventoryExample(root: string, add: Add): void {
  const file = TEMPLATE_FILES.inventory;
  const p = join(root, file);
  if (!existsSync(p)) {
    add(file, 0, 'missing-file', 'the pack file is missing');
    return;
  }
  try {
    parseInventory(new Uint8Array(readFileSync(p)));
  } catch (e) {
    add(file, 0, 'template-inventory', e instanceof InventoryError ? e.message : 'does not parse');
  }
}

/** The source folder the bundle is generated from (in this repository; absent from a fetched pack). */
export const sensorSourceDir = (root: string): string =>
  join(root, '..', '..', 'core', 'packages', 'script-monitor', 'src', 'sensor');

export function sensorSourceHash(dir: string): string {
  const h = createHash('sha256');
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
    h.update(`${name}\0${readFileSync(join(dir, name), 'utf8')}\0`);
  }
  return h.digest('hex');
}

function checkBundle(root: string, add: Add): void {
  const file = TEMPLATE_FILES.monitor;
  const text = read(root, file, add);
  if (text === null) return;
  const header = /^\/\/ source-sha256: ([0-9a-f]{64})$/m.exec(text);
  const dir = sensorSourceDir(root);
  if (!header) add(file, 0, 'template-bundle', 'no source-sha256 header: regenerate with scripts/bundle-monitor.mjs');
  else if (existsSync(dir) && header[1] !== sensorSourceHash(dir)) {
    add(file, 0, 'template-bundle', 'stale: run node packs/security/scripts/bundle-monitor.mjs');
  }
  const imports = [...text.matchAll(/^import\s.*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1] as string);
  for (const i of imports)
    if (!i.startsWith('node:')) add(file, 0, 'template-bundle', `imports ${i}: Node built-ins only`);
  if (/\beval\s*\(|new Function|child_process|node:vm|\bimport\s*\(/.test(text)) {
    add(file, 0, 'template-bundle', 'the sensor executes nothing');
  }
}

/** Every problem in the pack at `root`. Empty: the pack is fit to tag. */
export function lintPack(root: string): PackProblem[] {
  const problems: PackProblem[] = [];
  const add: Add = (file, line, rule, message) => problems.push({ file, line, rule, message });
  checkLayout(root, add);
  checkManifest(root, add);
  for (const a of AGENTS) checkAgent(root, a, add);
  const bodies = Object.fromEntries(SKILLS.map((s) => [s, checkSkill(root, s, add)])) as Record<
    (typeof SKILLS)[number],
    string | null
  >;
  checkDrift(bodies['script-triage'], bodies.scan, bodies['log-triage'], add);
  checkWorkflow(root, add);
  checkInventoryExample(root, add);
  checkBundle(root, add);
  problems.push(...readGoldens(root).problems, ...readLogGoldens(root).problems);
  return problems;
}
