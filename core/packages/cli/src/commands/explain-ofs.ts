// `factory explain [target]` on an OFS tree (plan-ofs §6.4, §6.5, §6.9, §7.1a, §9; WP8b). Four
// targets, each a set of rows with their origin (`file:line`, or `built-in`) and a note:
//   blueprint    every stage's worker, gates and edges, each `asf:` key with its description, and
//                the runtime additions the service makes to the stage's prompt (§6.5);
//   operations   `x-asf.operations`, the default where a key is absent, and when each takes effect
//                (§7.1a: at apply, or at the next service start);
//   automations  every automation's trigger, stage, lane and review budget;
//   deviations   the register of §6.9: where profile 1 reads OFS with other runtime semantics.
// A target may also be a row path or its prefix (`blueprint.triage`, `operations.dailyRunCap`).
// Only `.factory/` is read: never a host file, the store or the service. Pure over the file map.
import { ASF_PREDICATES, ASF_RUN_ENDED, OFS_DEVIATIONS } from '@asf/factory';
import { isMap, isSeq, LineCounter, type Node, parseDocument } from 'yaml';
import { line } from '../render.js';

export const OFS_EXPLAIN_TARGETS = ['blueprint', 'operations', 'automations', 'deviations'] as const;
export type OfsExplainTarget = (typeof OFS_EXPLAIN_TARGETS)[number];

type Value = string | number | boolean | null | (string | number | boolean)[];

export interface OfsExplainRow {
  path: string;
  value: Value;
  origin: { file: string; line: number } | 'built-in';
  /** What the value means or when it takes effect. */
  note?: string;
}

/**
 * §6.5: what the service adds to a stage's prompt at run time, beside its fixed `compose` kit
 * (`SV/run/executor.ts`: build and fix kinds get the checks rule and may get raise; event runs swap
 * the sre card in). A stage not listed gets none.
 */
const APP_SKILLS = "the app's attached skills (after the kit; skills/<n>/, §6.7)";
const VISUAL = 'the visual skills attached to the app (while the visual pack is pinned)';
const EXPLAIN = 'visual:explain and its optional explain field (while attached to the app)';
const CHECKS = 'the checks rule (skills/core-checks/)';
const RAISE = "the raise skill (skills/core-raise/), when the worker's tools has raise and the ceiling allows it";
const STDIN = "the step's stdin envelope (x-asf/kit/stdin.yaml; data, not system prompt)";
const SRE = "the sre card in place of the implementer's (event runs)";
export const STAGE_ADDITIONS: Readonly<Record<string, readonly string[]>> = {
  triage: [
    'the triage stdin envelope (x-asf/kit/triage-stdin.txt, appended, never replaced)',
    VISUAL,
    EXPLAIN,
    'the autopilot classification fields kind and risk (while classification is on; code)',
  ],
  spec: [
    'the new-product skill and its files (while the new-product pack is pinned; before the app skills)',
    APP_SKILLS,
    VISUAL,
    EXPLAIN,
    STDIN,
  ],
  build: [APP_SKILLS, CHECKS, RAISE, STDIN],
  fix: [APP_SKILLS, CHECKS, RAISE, STDIN],
  'conflict-fix': [APP_SKILLS, CHECKS, RAISE, STDIN],
  'event-build': [SRE, APP_SKILLS, CHECKS, RAISE, STDIN],
  'event-fix': [SRE, APP_SKILLS, CHECKS, RAISE, STDIN],
  'event-conflict-fix': [SRE, APP_SKILLS, CHECKS, RAISE, STDIN],
  verify: [APP_SKILLS, "visual:explain (a run's own verify step only)", STDIN],
  review: ["the app's skills attached for review", STDIN],
  ask: ["the raise skill, when the answer worker's tools has raise and the ceiling allows it", STDIN],
};

/** §7.1a: when each `x-asf.operations` key takes effect. */
const AT_APPLY = 'takes effect at apply';
const AT_START = 'takes effect at the next service start (factory status shows restart-needed)';

const DESCRIPTIONS: Readonly<Record<string, string>> = ASF_PREDICATES;

interface Yaml {
  file: string;
  /** Line of the document's first line in the file (frontmatter starts after `---`). */
  offset: number;
  contents: Node | null;
  lines: LineCounter;
  value: unknown;
}

function parseYaml(file: string, text: string, offset = 0): Yaml | null {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length > 0) return null;
  return { file, offset, contents: doc.contents as Node | null, lines, value: doc.toJS() };
}

/** The frontmatter of an OFS markdown file, or null. */
function frontmatter(file: string, text: string): Yaml | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  return m ? parseYaml(file, m[1] as string, 1) : null;
}

function nodeAt(y: Yaml, path: readonly (string | number)[]): Node | null {
  let n: unknown = y.contents;
  for (const k of path) {
    if (isMap(n)) n = n.get(k, true);
    else if (isSeq(n) && typeof k === 'number') n = n.get(k, true);
    else return null;
  }
  return (n as Node | undefined) ?? null;
}

/** `file:line` of the value at `path` (its key's line for a map entry), or null when absent. */
function originAt(y: Yaml, path: readonly (string | number)[]): { file: string; line: number } | null {
  const n = nodeAt(y, path);
  const start = n?.range?.[0];
  if (start === undefined) return null;
  return { file: y.file, line: y.lines.linePos(start).line + y.offset };
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const rec = (v: unknown): Record<string, unknown> => (isRec(v) ? v : {});

function rowValue(v: unknown): Value {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v) && v.every((x) => ['string', 'number', 'boolean'].includes(typeof x))) {
    return v as (string | number | boolean)[];
  }
  return JSON.stringify(v);
}

function describeWhen(when: unknown): string {
  const k = typeof when === 'string' ? when : '';
  return DESCRIPTIONS[k] ?? `${line(k)}: not an asf: key of this release`;
}

function blueprintRows(y: Yaml): OfsExplainRow[] {
  const rows: OfsExplainRow[] = [];
  const bp = rec(rec(y.value).blueprint);
  const at = (...p: (string | number)[]) => originAt(y, ['blueprint', ...p]) ?? 'built-in';
  if (Object.keys(bp).length === 0) return rows;
  rows.push({ path: 'blueprint.worker', value: rowValue(bp.worker ?? null), origin: at('worker') });
  const start = rec(bp.start);
  rows.push({ path: 'blueprint.start', value: rowValue(start.to ?? null), origin: at('start') });
  rows.push({ path: 'blueprint.ended', value: 'end', origin: 'built-in', note: ASF_RUN_ENDED });
  for (const [name, raw] of Object.entries(rec(bp.stages))) {
    const s = rec(raw);
    const base = `blueprint.${name}`;
    rows.push({
      path: `${base}.worker`,
      value: rowValue(s.worker ?? null),
      origin: at('stages', name, 'worker'),
      ...(typeof s.description === 'string' ? { note: line(s.description) } : {}),
    });
    for (const [gate, g] of Object.entries(rec(s.gates))) {
      const when = rec(g).when;
      rows.push({
        path: `${base}.gates.${gate}`,
        value: rowValue(when ?? null),
        origin: at('stages', name, 'gates', gate),
        note: describeWhen(when),
      });
    }
    if (typeof s.to === 'string') {
      rows.push({ path: `${base}.to`, value: s.to, origin: at('stages', name, 'to'), note: 'always' });
    } else if (Array.isArray(s.to)) {
      s.to.forEach((e, i) => {
        const edge = rec(e);
        rows.push({
          path: `${base}.to[${i}]`,
          value: rowValue(edge.stage ?? null),
          origin: at('stages', name, 'to', i),
          note: `when ${line(String(edge.when ?? ''))}: ${describeWhen(edge.when)}`,
        });
      });
    }
    const additions = STAGE_ADDITIONS[name] ?? [];
    rows.push({
      path: `${base}.additions`,
      value: additions.length > 0 ? [...additions] : [],
      origin: 'built-in',
      note:
        additions.length > 0
          ? 'added by the service at run time, beside the compose kit (§6.5)'
          : 'none: the compose kit alone',
    });
  }
  return rows;
}

function operationsRows(y: Yaml): OfsExplainRow[] {
  const xasf = rec(rec(y.value)['x-asf']);
  const ops = rec(xasf.operations);
  const mode = rec(xasf.deployment).mode;
  const capDefault: Value =
    mode === 'local' ? 1000 : mode === 'cloud' ? 10 : '1000 in local mode, 10 in a cloud install';
  const keys: [string, Value, string][] = [
    ['paused', false, AT_APPLY],
    ['pauseReason', '', AT_APPLY],
    ['pausedApps', [], AT_APPLY],
    ['dailyRunCap', capDefault, AT_APPLY],
    ['liveSteps', 1, AT_START],
    ['sessionPollSeconds', 60, AT_START],
  ];
  return keys.map(([k, def, when]) => {
    const set = Object.hasOwn(ops, k);
    const origin = set ? originAt(y, ['x-asf', 'operations', k]) : null;
    return {
      path: `operations.${k}`,
      value: set ? rowValue(ops[k]) : def,
      origin: origin ?? 'built-in',
      note: set ? when : `${when}; the default (x-asf.operations.${k} is not set)`,
    };
  });
}

function automationRows(files: ReadonlyMap<string, string>): OfsExplainRow[] {
  const rows: OfsExplainRow[] = [];
  const names = [...files.keys()]
    .map((p) => /^automations\/([^/]+)\/automation\.md$/.exec(p)?.[1])
    .filter((n): n is string => n !== undefined)
    .sort();
  for (const name of names) {
    const file = `automations/${name}/automation.md`;
    const y = frontmatter(file, files.get(file) as string);
    const base = `automations.${name}`;
    if (!y) {
      rows.push({ path: base, value: 'unreadable frontmatter', origin: { file, line: 1 } });
      continue;
    }
    const fm = rec(y.value);
    const at = (...p: (string | number)[]) => originAt(y, p) ?? 'built-in';
    const trig = rec(Array.isArray(fm.triggers) ? fm.triggers[0] : undefined);
    const sched = rec(trig.schedule);
    const trigger =
      typeof sched.cron === 'string'
        ? `schedule ${sched.cron}`
        : `${String(trig.provider ?? '?')}/${String(trig.event ?? '?')}`;
    rows.push({ path: `${base}.trigger`, value: trigger, origin: at('triggers', 0) });
    rows.push({ path: `${base}.stage`, value: rowValue(fm.stage ?? null), origin: at('stage') });
    const enabled = fm.enabled === undefined ? true : fm.enabled;
    rows.push({
      path: `${base}.enabled`,
      value: rowValue(enabled),
      origin: fm.enabled === undefined ? 'built-in' : at('enabled'),
      note: AT_APPLY,
    });
    const x = rec(fm['x-asf']);
    if (x.lane !== undefined) rows.push({ path: `${base}.lane`, value: rowValue(x.lane), origin: at('x-asf', 'lane') });
    if (x.maxOpenPRs !== undefined) {
      rows.push({
        path: `${base}.maxOpenPRs`,
        value: rowValue(x.maxOpenPRs),
        origin: at('x-asf', 'maxOpenPRs'),
        note: 'pull requests of this lane that hold a review slot at a time',
      });
    }
  }
  return rows;
}

function deviationRows(): OfsExplainRow[] {
  return OFS_DEVIATIONS.map((d) => ({
    path: `deviations.${d.id}`,
    value: d.asf,
    origin: 'built-in' as const,
    note: `OFS: ${d.ofs}. Why: ${d.why}`,
  }));
}

/** Every row of an OFS tree (files by path relative to `.factory/`), then filtered by `target`. */
export function explainOfsRows(
  files: ReadonlyMap<string, string>,
  target?: string,
): { ok: true; rows: OfsExplainRow[] } | { ok: false; why: string } {
  const text = files.get('factory.yaml');
  const y = text === undefined ? null : parseYaml('factory.yaml', text);
  if (!y || !isRec(y.value)) return { ok: false, why: 'factory.yaml is not readable YAML' };
  const all = [...blueprintRows(y), ...operationsRows(y), ...automationRows(files), ...deviationRows()];
  if (target === undefined) return { ok: true, rows: all };
  const rows = all.filter(
    (r) => r.path === target || r.path.startsWith(`${target}.`) || r.path.startsWith(`${target}[`),
  );
  return { ok: true, rows };
}

export function renderOfsRows(rows: readonly OfsExplainRow[]): string {
  const fmt = (v: Value) =>
    v === null ? 'null' : Array.isArray(v) ? `[${v.map((x) => line(String(x))).join('; ')}]` : line(String(v));
  const width = (f: (r: OfsExplainRow) => string, max: number) =>
    Math.min(max, Math.max(0, ...rows.map((r) => f(r).length)));
  const pw = width((r) => line(r.path), 48);
  const vw = width((r) => fmt(r.value), 24);
  return rows
    .map((r) =>
      [
        line(r.path).padEnd(pw),
        fmt(r.value).padEnd(vw),
        typeof r.origin === 'string' ? r.origin : `${line(r.origin.file)}:${r.origin.line}`,
        r.note ? line(r.note) : '',
      ]
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}
