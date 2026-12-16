// plan-ofs WP7c (§7.6): `proposeEdit(tree, edits)`, the settings writer. Pure: the tree is the
// `.factory/` folder as bytes by path (as `loadFactory` takes it), the result is the changed files
// and the problems. In order:
// 1. each edit is applied with the `yaml` Document API, which keeps comments, order and quoting
//    (`factory.yaml`, an automation's frontmatter), or adds a whole new file (onboarding's report
//    and drafts);
// 2. `checkDeclared`, independent of step 1: every changed file is one an edit declared, and in it
//    nothing changed outside the declared YAML paths (an automation's body never changes). This is
//    the generalised onboarding `controlFiles` allowlist (S1, S24);
// 3. the whole resulting tree is validated (`loadFactory`: O1–O5, A1–A5) before any pull request;
// 4. for `addApp`, the effective checks the legacy `renderOnboarding` ran: the app is in the config
//    with exactly its level's triggers and review mark, and not in `mergeTiers.autoMerge.apps`.
// No edit changes nothing: an edit list that changes no byte is refused (`edit-no-change`).
import type { EffectiveConfig, Repo, SpecProblem } from '@asf/api';
import {
  APP_COLORS,
  APP_REVIEWS,
  findHiddenText,
  fixtureGlobProblem,
  LEVEL_TRIGGERS,
  ONBOARD_GAP_CODES,
  OnboardReportSchema,
  RepoSchema,
  WorkItemKeySchema,
} from '@asf/api';
import { type Document, isMap, isScalar, isSeq, parse, parseDocument } from 'yaml';
import { diag, type FactoryDiagnostic } from '../diagnostics.js';
import { type LoadedFactory, type LoadHostView, loadFactory, toSpecProblem } from '../load.js';
import {
  type AddAppEdit,
  automationFile,
  CONVENTIONS_SKILL_FILE,
  type Declared,
  FACTORY_YAML,
  onboardingReportFile,
  type SetAppPausedEdit,
  type SetAppTriggersEdit,
  type SetAutomationEnabledEdit,
  type SetOperationEdit,
  type SetPausedEdit,
  type TypedEdit,
  verifySkillFile,
} from './edits.js';
import { changedLines, eolOf, fromLf, keepUntouchedLines, type Meaning, toLf } from './lines.js';
import { DNS_LABEL, HiddenText, reportMarkdown } from './onboarding-report.js';

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One file the proposal changes, by tree path; `before` null: a new file. */
export interface ProposedFile {
  readonly path: string;
  readonly before: string | null;
  readonly after: string;
}

export interface ProposeInput {
  /** Every file of `.factory/` at `commit`, by path relative to it (`Forge.readProtectedTree`). */
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly commit: string;
  readonly controlRepo: Repo;
  /** The host half (`host.yaml` secrets and trust), so the tree is validated as apply validates it. */
  readonly host?: LoadHostView;
}

export type ProposeResult =
  | {
      readonly ok: true;
      readonly files: readonly ProposedFile[];
      /** One line per edit: the slot, its value before and after (the pull request body's rows). */
      readonly explain: readonly string[];
      readonly loaded: LoadedFactory;
    }
  | { readonly ok: false; readonly diagnostics: readonly SpecProblem[] };

const decoder = new TextDecoder('utf-8', { fatal: true });
function textOf(bytes: Uint8Array | undefined): string | null {
  if (bytes === undefined) return null;
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  if (isRecord(a) && isRecord(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

const clone = (v: unknown): unknown => (v === undefined ? undefined : structuredClone(v));

/** A Markdown resource split as `@asf/ofs` splits it: the frontmatter text and the raw body. */
export function splitFrontmatter(text: string): { frontmatter: string; body: string } | null {
  const lines = text.split('\n');
  if (lines[0] !== '---') return null;
  const close = lines.indexOf('---', 1);
  if (close < 0) return null;
  return { frontmatter: lines.slice(1, close).join('\n'), body: lines.slice(close + 1).join('\n') };
}

function parsePlain(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: parse(text, { uniqueKeys: true }) as unknown };
  } catch {
    return { ok: false };
  }
}

/** What a tree file means, for the line checks: a YAML file's value; a Markdown file's frontmatter and body. */
function meaningOf(path: string): Meaning {
  if (!path.endsWith('.md')) return parsePlain;
  return (text) => {
    const s = splitFrontmatter(text);
    if (!s) return { ok: false };
    const fm = parsePlain(s.frontmatter);
    return fm.ok ? { ok: true, value: { frontmatter: fm.value ?? {}, body: s.body } } : { ok: false };
  };
}

// ---- the declared slots (what `strip` removes before before and after are compared) ----

function stripOperations(keys: readonly string[]): (doc: unknown) => unknown {
  return (doc) => {
    const d = clone(doc);
    const xa = isRecord(d) ? d['x-asf'] : undefined;
    if (!isRecord(xa)) return d;
    const ops = xa.operations;
    // `operations:` left empty (null) is the slot with nothing in it, as an absent block is.
    if (ops === null) delete xa.operations;
    if (!isRecord(ops)) return d;
    for (const k of keys) delete ops[k];
    if (Object.keys(ops).length === 0) delete xa.operations;
    return d;
  };
}

function stripAppKey(app: string, key: string): (doc: unknown) => unknown {
  return (doc) => {
    const d = clone(doc);
    const repos = isRecord(d) && Array.isArray(d.repositories) ? d.repositories : [];
    for (const r of repos) {
      const apps = isRecord(r) && isRecord(r['x-asf']) ? r['x-asf'].apps : undefined;
      if (isRecord(apps) && isRecord(apps[app])) delete (apps[app] as Rec)[key];
    }
    return d;
  };
}

/** addApp's slot: the app's entry, and the repository entry made for it alone (nothing else in it). */
function stripApp(app: string): (doc: unknown) => unknown {
  return (doc) => {
    const d = clone(doc);
    if (!isRecord(d) || !Array.isArray(d.repositories)) return d;
    d.repositories = d.repositories.filter((r) => {
      if (!isRecord(r)) return true;
      const xa = r['x-asf'];
      const apps = isRecord(xa) ? xa.apps : undefined;
      if (!isRecord(apps) || !Object.hasOwn(apps, app)) return true;
      delete apps[app];
      const onlyThat =
        Object.keys(apps).length === 0 &&
        isRecord(xa) &&
        Object.keys(xa).length === 1 &&
        Object.keys(r).every((k) => k === 'owner' || k === 'name' || k === 'x-asf');
      return !onlyThat;
    });
    if ((d.repositories as unknown[]).length === 0) delete d.repositories;
    return d;
  };
}

const stripKey =
  (key: string) =>
  (doc: unknown): unknown => {
    const d = clone(doc);
    if (isRecord(d)) delete d[key];
    return d;
  };

/** The files and slots each edit may change (§7.6: "each edit declares the exact files and YAML paths"). */
export function declaredOf(e: TypedEdit): Declared[] {
  switch (e.kind) {
    case 'setOperation':
      return [{ file: FACTORY_YAML, kind: 'yaml', strip: stripOperations([e.key]) }];
    case 'setPaused':
      return [{ file: FACTORY_YAML, kind: 'yaml', strip: stripOperations(['paused', 'pauseReason']) }];
    case 'setAppPaused':
      return [{ file: FACTORY_YAML, kind: 'yaml', strip: stripOperations(['pausedApps']) }];
    case 'setAutomationEnabled':
      return [{ file: automationFile(e.name), kind: 'frontmatter', strip: stripKey('enabled') }];
    case 'setAppTriggers':
      return [{ file: FACTORY_YAML, kind: 'yaml', strip: stripAppKey(e.app, 'triggers') }];
    case 'addApp':
      return [
        { file: FACTORY_YAML, kind: 'yaml', strip: stripApp(e.app) },
        { file: onboardingReportFile(e.app), kind: 'new' },
        ...Object.keys(e.drafts ?? {}).map((file): Declared => ({ file, kind: 'new' })),
      ];
  }
}

const outside = (file: string, message: string): FactoryDiagnostic =>
  diag(
    'edit-outside-declared',
    file,
    message,
    'nothing was proposed; this is a writer fault: report it, and make the change by hand in a pull request',
  );

/**
 * Step 2, independent of how the edits were applied: every path whose bytes differ is a declared
 * file, a `new` file did not exist before, and a YAML or frontmatter file differs only inside its
 * declared slots (a frontmatter file's body is byte-equal). Errors only; empty: the change is in scope.
 */
export function checkDeclared(
  before: ReadonlyMap<string, Uint8Array>,
  after: ReadonlyMap<string, Uint8Array>,
  declared: readonly Declared[],
): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const paths = new Set([...before.keys(), ...after.keys()]);
  const same = (a: Uint8Array | undefined, b: Uint8Array | undefined) =>
    a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => x === b[i]);
  for (const path of [...paths].sort()) {
    const b = before.get(path);
    const a = after.get(path);
    if (same(b, a)) continue;
    const decls = declared.filter((d) => d.file === path);
    if (decls.length === 0) {
      out.push(outside(path, `${path} changed, and no edit declares it`));
      continue;
    }
    if (a === undefined) {
      out.push(outside(path, `${path} was removed; no edit removes a file`));
      continue;
    }
    if (decls.some((d) => d.kind === 'new')) {
      if (b !== undefined || decls.some((d) => d.kind !== 'new')) {
        out.push(outside(path, `${path} exists already; the edit may only add it`));
      }
      continue;
    }
    const bRaw = textOf(b);
    const aRaw = textOf(a);
    if (bRaw === null || aRaw === null) {
      out.push(outside(path, `${path} is not UTF-8 text before and after`));
      continue;
    }
    const eol = eolOf(bRaw);
    if (eolOf(aRaw) !== eol && aRaw.includes('\n')) {
      out.push(outside(path, `${path}: its line endings changed`));
      continue;
    }
    const bt = toLf(bRaw, eol);
    const at = toLf(aRaw, eol);
    // Per line: every changed line is one an edit needs. Putting back each line whose change
    // means nothing (a re-laid-out line, a rewritten comment) must leave the file as it is.
    const kept = keepUntouchedLines(bt, at, meaningOf(path), deepEqual);
    if (kept === null) {
      out.push(outside(path, `${path} is too large for the writer to compare`));
      continue;
    }
    if (kept !== at) {
      const bad = changedLines(kept, at)[0] ?? 1;
      out.push(outside(path, `${path}: line ${bad} changed, and no edit needs it`));
      continue;
    }
    let bDoc: unknown;
    let aDoc: unknown;
    if (decls.every((d) => d.kind === 'yaml')) {
      const pb = parsePlain(bt);
      const pa = parsePlain(at);
      if (!pb.ok || !pa.ok) {
        out.push(outside(path, `${path} does not parse before and after`));
        continue;
      }
      bDoc = pb.value;
      aDoc = pa.value;
    } else if (decls.every((d) => d.kind === 'frontmatter')) {
      const sb = splitFrontmatter(bt);
      const sa = splitFrontmatter(at);
      if (!sb || !sa || sb.body !== sa.body) {
        out.push(outside(path, `${path}: only its frontmatter may change`));
        continue;
      }
      const pb = parsePlain(sb.frontmatter);
      const pa = parsePlain(sa.frontmatter);
      if (!pb.ok || !pa.ok) {
        out.push(outside(path, `${path}'s frontmatter does not parse before and after`));
        continue;
      }
      bDoc = pb.value ?? {};
      aDoc = pa.value ?? {};
    } else {
      out.push(outside(path, `${path} is declared in two ways`));
      continue;
    }
    for (const d of decls) {
      if (d.kind !== 'yaml' && d.kind !== 'frontmatter') continue;
      bDoc = d.strip(bDoc);
      aDoc = d.strip(aDoc);
    }
    if (!deepEqual(bDoc, aDoc)) out.push(outside(path, `${path} changed outside the declared settings`));
  }
  return out;
}

// ---- step 1: applying the edits ----

interface Work {
  readonly before: ReadonlyMap<string, Uint8Array>;
  factory: Document | null;
  /** Only a changed document is written back (a re-serialised one may differ in layout alone). */
  factoryDirty: boolean;
  readonly frontmatter: Map<string, { doc: Document; body: string; dirty: boolean }>;
  readonly added: Map<string, string>;
  readonly problems: FactoryDiagnostic[];
}

/** No folding, and flow collections as people write them (`[a, b]`, `{k: v}`); the rest is put back by `keepUntouchedLines`. */
const LINE = { lineWidth: 0, flowCollectionPadding: false } as const;

function factoryDoc(w: Work): Document | null {
  if (w.factory) return w.factory;
  const text = textOf(w.before.get(FACTORY_YAML));
  if (text === null) {
    w.problems.push(
      diag('edit-base-invalid', FACTORY_YAML, 'factory.yaml is missing or not UTF-8', 'fix the tree by hand first'),
    );
    return null;
  }
  const doc = parseDocument(toLf(text, eolOf(text)), { uniqueKeys: true });
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    w.problems.push(
      diag('edit-base-invalid', FACTORY_YAML, 'factory.yaml does not parse as one mapping', 'fix it by hand first'),
    );
    return null;
  }
  w.factory = doc;
  return doc;
}

const unknownTarget = (file: string, message: string): FactoryDiagnostic =>
  diag('edit-unknown-target', file, message, 'name a target the applied tree has');

/** The index of the repository entry holding `app`, or -1; more than one: -2. */
function repoIndexOfApp(doc: Document, app: string): number {
  const repos = (doc.toJS() as Rec).repositories;
  if (!Array.isArray(repos)) return -1;
  const hits = repos
    .map((r, i) =>
      isRecord(r) && isRecord(r['x-asf']) && isRecord(r['x-asf'].apps) && app in r['x-asf'].apps ? i : -1,
    )
    .filter((i) => i >= 0);
  return hits.length === 0 ? -1 : hits.length > 1 ? -2 : (hits[0] as number);
}

function flowSeq(doc: Document, items: readonly unknown[]) {
  const node = doc.createNode([...items]);
  if (isSeq(node)) node.flow = true;
  return node;
}

function applyOperation(w: Work, path: string[], value: unknown): void {
  const doc = factoryDoc(w);
  if (!doc) return;
  const xa = doc.get('x-asf', true);
  const ops = isMap(xa) ? xa.get('operations', true) : undefined;
  // `operations:` with no value is an empty mapping to fill; any other non-mapping is refused.
  const emptyOps = isScalar(ops) && ops.value === null;
  if ((xa !== undefined && !isMap(xa)) || (ops !== undefined && !emptyOps && !isMap(ops))) {
    w.problems.push(
      diag(
        'edit-base-invalid',
        FACTORY_YAML,
        'x-asf or x-asf.operations in factory.yaml is not a mapping',
        'fix it by hand first',
      ),
    );
    return;
  }
  if (emptyOps) doc.setIn(['x-asf', 'operations'], doc.createNode({}));
  doc.setIn(['x-asf', 'operations', ...path], Array.isArray(value) ? flowSeq(doc, value) : value);
  w.factoryDirty = true;
}

function applySetOperation(w: Work, e: SetOperationEdit): void {
  applyOperation(w, [e.key], e.value);
}

function applySetPaused(w: Work, e: SetPausedEdit): void {
  applyOperation(w, ['paused'], e.paused);
  if (e.reason !== undefined) applyOperation(w, ['pauseReason'], e.reason);
}

function applySetAppPaused(w: Work, e: SetAppPausedEdit): void {
  const doc = factoryDoc(w);
  if (!doc) return;
  if (repoIndexOfApp(doc, e.app) < 0) {
    w.problems.push(unknownTarget(FACTORY_YAML, `no app ${e.app} in repositories[].x-asf.apps`));
    return;
  }
  const ops = (doc.toJS() as Rec)['x-asf'];
  const current = isRecord(ops) && isRecord(ops.operations) ? ops.operations.pausedApps : undefined;
  const list = Array.isArray(current) ? current.filter((a): a is string => typeof a === 'string') : [];
  const next = e.paused ? (list.includes(e.app) ? list : [...list, e.app]) : list.filter((a) => a !== e.app);
  if (deepEqual(next, list) && Array.isArray(current)) return;
  if (next.length === 0 && current === undefined) return;
  applyOperation(w, ['pausedApps'], next);
}

function applySetAppTriggers(w: Work, e: SetAppTriggersEdit): void {
  const doc = factoryDoc(w);
  if (!doc) return;
  const i = repoIndexOfApp(doc, e.app);
  if (i < 0) {
    w.problems.push(unknownTarget(FACTORY_YAML, `no single app ${e.app} in repositories[].x-asf.apps`));
    return;
  }
  doc.setIn(['repositories', i, 'x-asf', 'apps', e.app, 'triggers'], flowSeq(doc, e.triggers));
  w.factoryDirty = true;
}

function applySetAutomationEnabled(w: Work, e: SetAutomationEnabledEdit): void {
  const file = automationFile(e.name);
  let entry = w.frontmatter.get(file);
  if (!entry) {
    const raw = textOf(w.before.get(file));
    if (raw === null) {
      w.problems.push(unknownTarget(file, `no automation ${e.name}`));
      return;
    }
    const split = splitFrontmatter(toLf(raw, eolOf(raw)));
    const doc: Document | null = split ? parseDocument(split.frontmatter, { uniqueKeys: true }) : null;
    if (!split || !doc || doc.errors.length > 0 || !(doc.contents === null || isMap(doc.contents))) {
      w.problems.push(diag('edit-base-invalid', file, `${file} has no readable frontmatter`, 'fix it by hand first'));
      return;
    }
    if (doc.contents === null) (doc as Document).contents = doc.createNode({});
    entry = { doc, body: split.body, dirty: false };
    w.frontmatter.set(file, entry);
  }
  const now = entry.doc.get('enabled');
  // Absent is enabled (OFS: `enabled` defaults to true); enabling it then changes nothing.
  if (e.enabled && (now === undefined || now === true)) return;
  entry.doc.set('enabled', e.enabled);
  entry.dirty = true;
}

const onboardRefusal = (
  rule:
    | 'onboard.app-name'
    | 'onboard.report-invalid'
    | 'onboard.level-mismatch'
    | 'onboard.secret-finding'
    | 'onboard.input-invalid'
    | 'onboard.hidden-text'
    | 'onboard.app-exists'
    | 'onboard.not-one-app'
    | 'onboard.auto-merge-app',
  file: string,
  message: string,
  fix: string,
): FactoryDiagnostic => diag(rule, file, message, fix);

/** The checks `renderOnboarding` ran on its input, then the entry and the report (onboarding §1). */
function applyAddApp(w: Work, e: AddAppEdit): void {
  const reportFile = DNS_LABEL.test(e.app) ? onboardingReportFile(e.app) : FACTORY_YAML;
  const again = 'Run onboarding again.';
  if (![1, 2, 3, 4].includes(e.level)) {
    w.problems.push(onboardRefusal('onboard.level-mismatch', reportFile, "the level differs from the report's", again));
    return;
  }
  if (!DNS_LABEL.test(e.app)) {
    w.problems.push(
      onboardRefusal('onboard.app-name', FACTORY_YAML, 'the app name is not a DNS label', 'Use a-z, 0-9 and -.'),
    );
    return;
  }
  const parsed = OnboardReportSchema.safeParse(e.report);
  if (!parsed.success) {
    w.problems.push(
      onboardRefusal('onboard.report-invalid', reportFile, 'the onboarding report fails its schema', again),
    );
    return;
  }
  const report = parsed.data;
  if (report.level !== Math.min(e.level, 2)) {
    w.problems.push(onboardRefusal('onboard.level-mismatch', reportFile, "the level differs from the report's", again));
    return;
  }
  if (report.secretFindings > 0) {
    w.problems.push(
      onboardRefusal(
        'onboard.secret-finding',
        reportFile,
        `the onboarding step reported ${report.secretFindings} secret finding(s); no pull request is opened`,
        'Remove the secrets from the repo and rotate them, then onboard again.',
      ),
    );
    return;
  }
  if (
    !RepoSchema.safeParse(e.repo).success ||
    !WorkItemKeySchema.safeParse(e.key).success ||
    (e.reviews !== undefined && !(APP_REVIEWS as readonly string[]).includes(e.reviews))
  ) {
    w.problems.push(onboardRefusal('onboard.input-invalid', reportFile, 'the repo or item key is malformed', again));
    return;
  }
  const gaps = e.serviceGaps;
  if (gaps !== undefined && !gaps.every((c) => (ONBOARD_GAP_CODES as readonly string[]).includes(c))) {
    w.problems.push(onboardRefusal('onboard.input-invalid', reportFile, 'a service gap code is unknown', again));
    return;
  }
  const serviceGaps = gaps === undefined ? null : ONBOARD_GAP_CODES.filter((c) => gaps.includes(c));
  const fx = e.secretScan;
  if (
    fx !== undefined &&
    (fx.fixtures.length === 0 ||
      fx.fixtures.some((g) => fixtureGlobProblem(g) !== null) ||
      fx.reason.length === 0 ||
      ![...fx.hits, ...(fx.paths ?? [])].every(
        (h) => /^[a-z][a-z0-9-]{0,63}$/.test(h.rule) && Number.isSafeInteger(h.count) && h.count >= 0,
      ))
  ) {
    w.problems.push(
      onboardRefusal('onboard.input-invalid', reportFile, 'the secret-scan fixtures are malformed', again),
    );
    return;
  }
  // The colour is one of APP_COLORS; related apps are DNS labels, each once (validate checks they are listed).
  const color = e.display?.color;
  const related = e.related ?? [];
  if (
    (color !== undefined && !(APP_COLORS as readonly string[]).includes(color)) ||
    related.some((a) => !DNS_LABEL.test(a)) ||
    new Set(related).size !== related.length
  ) {
    w.problems.push(
      onboardRefusal('onboard.input-invalid', reportFile, 'the colour or related apps are malformed', again),
    );
    return;
  }
  // Step 5's drafts: only the two skill paths, each only when the tree lacks it.
  const allowedDrafts = new Set([CONVENTIONS_SKILL_FILE, verifySkillFile(e.app)]);
  for (const [path, text] of Object.entries(e.drafts ?? {})) {
    if (!allowedDrafts.has(path) || w.before.has(path) || typeof text !== 'string' || text.length === 0) {
      w.problems.push(onboardRefusal('onboard.input-invalid', path, 'a draft is not one onboarding may add', again));
      return;
    }
    if (findHiddenText(text).length > 0) {
      w.problems.push(onboardRefusal('onboard.hidden-text', path, 'a draft holds hidden text', again));
      return;
    }
  }
  const doc = factoryDoc(w);
  if (!doc) return;
  const exists = (doc.toJS() as Rec).repositories;
  const listed =
    Array.isArray(exists) &&
    exists.some((r) => isRecord(r) && isRecord(r['x-asf']) && isRecord(r['x-asf'].apps) && e.app in r['x-asf'].apps);
  if (listed || w.before.has(onboardingReportFile(e.app))) {
    w.problems.push(
      onboardRefusal('onboard.app-exists', FACTORY_YAML, `app ${e.app} is already listed`, 'Choose another name.'),
    );
    return;
  }
  const reviewsOptional = e.reviews === 'optional';
  let markdown: string;
  try {
    markdown = reportMarkdown({
      app: e.app,
      repoUrl: `https://github.com/${e.repo.owner}/${e.repo.name}`,
      key: e.key,
      level: e.level,
      report,
      serviceGaps,
      reviewsOptional,
      secretScan: fx ?? null,
    });
  } catch (err) {
    if (!(err instanceof HiddenText)) throw err;
    w.problems.push(
      onboardRefusal(
        'onboard.hidden-text',
        reportFile,
        'the report holds hidden characters',
        'Run onboarding again; hidden text is never published.',
      ),
    );
    return;
  }
  if (findHiddenText(markdown).length > 0) {
    w.problems.push(onboardRefusal('onboard.hidden-text', reportFile, 'the rendered report holds hidden text', again));
    return;
  }

  // The entry: exactly the level's triggers, `reviews: optional` only when the service read it so,
  // and `untested: true` at level 1 only (no auto-accept, no auto-merge). Then the accepted
  // estimate's colour and related apps, when it set them.
  const entry = doc.createNode({
    triggers: [...LEVEL_TRIGGERS[e.level]],
    ...(reviewsOptional ? { reviews: 'optional' } : {}),
    ...(e.level === 1 ? { untested: true } : {}),
    ...(color !== undefined ? { display: { color } } : {}),
    ...(related.length > 0 ? { related: [...related] } : {}),
  });
  if (isMap(entry)) {
    for (const key of ['triggers', 'related']) {
      const t = entry.get(key, true);
      if (isSeq(t)) t.flow = true;
    }
  }
  const repos = (doc.toJS() as Rec).repositories;
  const at = Array.isArray(repos)
    ? repos.findIndex(
        (r) =>
          isRecord(r) &&
          String(r.owner).toLowerCase() === e.repo.owner.toLowerCase() &&
          String(r.name).toLowerCase() === e.repo.name.toLowerCase(),
      )
    : -1;
  if (at >= 0) {
    doc.setIn(['repositories', at, 'x-asf', 'apps', e.app], entry);
  } else {
    const repoNode = doc.createNode({ owner: e.repo.owner, name: e.repo.name, 'x-asf': { apps: {} } });
    if (isMap(repoNode)) {
      const xa = repoNode.get('x-asf', true);
      if (isMap(xa)) {
        const apps = xa.get('apps', true);
        if (isMap(apps)) apps.set(e.app, entry);
      }
    }
    if (isSeq(doc.get('repositories', true))) doc.addIn(['repositories'], repoNode);
    else doc.set('repositories', doc.createNode([repoNode]));
  }
  w.factoryDirty = true;
  w.added.set(onboardingReportFile(e.app), markdown);
  for (const [path, text] of Object.entries(e.drafts ?? {})) w.added.set(path, text);
}

function apply(w: Work, e: TypedEdit): void {
  try {
    applyOne(w, e);
  } catch {
    // A shape the checks above did not foresee (a scalar where a mapping goes): refused, never thrown.
    w.problems.push(
      diag(
        'edit-base-invalid',
        FACTORY_YAML,
        `the ${e.kind} edit does not fit the tree's shape`,
        'fix it by hand first',
      ),
    );
  }
}

function applyOne(w: Work, e: TypedEdit): void {
  switch (e.kind) {
    case 'setOperation':
      applySetOperation(w, e);
      return;
    case 'setPaused':
      applySetPaused(w, e);
      return;
    case 'setAppPaused':
      applySetAppPaused(w, e);
      return;
    case 'setAutomationEnabled':
      applySetAutomationEnabled(w, e);
      return;
    case 'setAppTriggers':
      applySetAppTriggers(w, e);
      return;
    case 'addApp':
      applyAddApp(w, e);
      return;
  }
}

// ---- the explain rows (fixed text around names and values) ----

function get(doc: unknown, path: readonly (string | number)[]): unknown {
  let v: unknown = doc;
  for (const k of path) {
    if (typeof k === 'number') v = Array.isArray(v) ? v[k] : undefined;
    else v = isRecord(v) ? v[k] : undefined;
  }
  return v;
}

const shown = (v: unknown): string => (v === undefined ? '(unset)' : JSON.stringify(v));

function appSlot(doc: unknown, app: string, key: string): unknown {
  const repos = get(doc, ['repositories']);
  if (!Array.isArray(repos)) return undefined;
  for (const r of repos) {
    const entry = get(r, ['x-asf', 'apps', app]);
    if (entry !== undefined) return key === '' ? entry : get(entry, [key]);
  }
  return undefined;
}

function explainOf(e: TypedEdit, before: unknown, after: unknown, fm: (name: string) => [unknown, unknown]): string[] {
  const op = (k: string) =>
    `x-asf.operations.${k}: ${shown(get(before, ['x-asf', 'operations', k]))} → ${shown(get(after, ['x-asf', 'operations', k]))}`;
  switch (e.kind) {
    case 'setOperation':
      return [op(e.key)];
    case 'setPaused':
      return [op('paused'), ...(e.reason !== undefined ? [op('pauseReason')] : [])];
    case 'setAppPaused':
      return [op('pausedApps')];
    case 'setAutomationEnabled': {
      const [b, a] = fm(e.name);
      return [
        `automations/${e.name} enabled: ${shown(get(b, ['enabled']) ?? true)} → ${shown(get(a, ['enabled']) ?? true)}`,
      ];
    }
    case 'setAppTriggers':
      return [
        `app ${e.app} triggers: ${shown(appSlot(before, e.app, 'triggers'))} → ${shown(appSlot(after, e.app, 'triggers'))}`,
      ];
    case 'addApp':
      return [`app ${e.app} added: ${shown(appSlot(after, e.app, ''))}`];
  }
}

/**
 * A rewritten file that means what it meant (the same document, and the same body for a Markdown
 * file): left as it was, so a value set to what it already is changes no byte.
 */
function sameMeaning(path: string, beforeRaw: string, afterRaw: string): boolean {
  const before = toLf(beforeRaw, eolOf(beforeRaw));
  const after = toLf(afterRaw, eolOf(afterRaw));
  if (path.endsWith('.md')) {
    const b = splitFrontmatter(before);
    const a = splitFrontmatter(after);
    if (!b || !a || b.body !== a.body) return false;
    const pb = parsePlain(b.frontmatter);
    const pa = parsePlain(a.frontmatter);
    return pb.ok && pa.ok && deepEqual(pb.value ?? {}, pa.value ?? {});
  }
  const pb = parsePlain(before);
  const pa = parsePlain(after);
  return pb.ok && pa.ok && deepEqual(pb.value, pa.value);
}

/** `proposeEdit(tree, edits)` (§7.6): the changed files, or the problems; nothing is written. */
export function proposeEdit(input: ProposeInput, edits: readonly TypedEdit[]): ProposeResult {
  const refused = (ds: readonly FactoryDiagnostic[]): ProposeResult => ({
    ok: false,
    diagnostics: ds.map(toSpecProblem),
  });
  if (edits.length === 0) {
    return refused([diag('edit-no-change', FACTORY_YAML, 'no edit was given', 'name at least one edit')]);
  }
  const w: Work = {
    before: input.files,
    factory: null,
    factoryDirty: false,
    frontmatter: new Map(),
    added: new Map(),
    problems: [],
  };
  for (const e of edits) {
    apply(w, e);
    if (w.problems.length > 0) return refused(w.problems);
  }

  // The resulting tree.
  const enc = new TextEncoder();
  const after = new Map(input.files);
  const changedText = new Map<string, string>();
  if (w.factory && w.factoryDirty) changedText.set(FACTORY_YAML, w.factory.toString(LINE));
  for (const [file, { doc, body, dirty }] of w.frontmatter) {
    if (!dirty) continue;
    const fm = doc.toString(LINE).replace(/\n$/, '');
    changedText.set(file, ['---', ...(fm === '{}' ? [] : [fm]), '---', body].join('\n'));
  }
  for (const [file, text] of w.added) changedText.set(file, text);
  const files: ProposedFile[] = [];
  for (const [path, serialised] of [...changedText].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const beforeText = textOf(input.files.get(path));
    let text = serialised;
    if (beforeText !== null) {
      // Only the lines the edits need change; every other line keeps its bytes and line ending.
      const eol = eolOf(beforeText);
      const kept = keepUntouchedLines(toLf(beforeText, eol), serialised, meaningOf(path), deepEqual);
      if (kept === null) {
        return refused([
          diag('edit-base-invalid', path, `${path} is too large for the writer`, 'make the change by hand'),
        ]);
      }
      text = fromLf(kept, eol);
    }
    if (beforeText === text || (beforeText !== null && sameMeaning(path, beforeText, text))) continue;
    after.set(path, enc.encode(text));
    files.push({ path, before: beforeText, after: text });
  }
  if (files.length === 0) {
    return refused([
      diag('edit-no-change', FACTORY_YAML, 'the edits change nothing: the tree already says so', 'nothing to propose'),
    ]);
  }

  // Step 2: the declared scope, checked on bytes and parsed documents alone.
  const scope = checkDeclared(input.files, after, edits.flatMap(declaredOf));
  if (scope.length > 0) return refused(scope);

  // Step 3: the whole resulting tree.
  const r = loadFactory({
    files: after,
    commit: input.commit,
    controlRepo: input.controlRepo,
    ...(input.host ? { host: input.host } : {}),
  });
  if (!r.ok) return { ok: false, diagnostics: r.problems };

  // Step 4: onboarding's effective checks (as `renderOnboarding`'s, on the effective config).
  for (const e of edits) {
    if (e.kind !== 'addApp') continue;
    const p = addAppEffectiveProblem(r.loaded.config, e);
    if (p) return refused([p]);
  }

  const plain = (text: string | null) => (text === null ? undefined : (parsePlain(text) as { value?: unknown }).value);
  const factoryBefore = plain(textOf(input.files.get(FACTORY_YAML)));
  const factoryAfter = plain(textOf(after.get(FACTORY_YAML)));
  const fmOf = (name: string): [unknown, unknown] => {
    const f = automationFile(name);
    const read = (bytes: Uint8Array | undefined) => {
      const t = textOf(bytes) ?? '';
      const s = splitFrontmatter(toLf(t, eolOf(t)));
      return s ? plain(s.frontmatter) : undefined;
    };
    return [read(input.files.get(f)), read(after.get(f))];
  };
  return {
    ok: true,
    files,
    // One row per slot: two edits of one setting show it once, from the tree's value to the last.
    explain: [...new Set(edits.flatMap((e) => explainOf(e, factoryBefore, factoryAfter, fmOf)))],
    loaded: r.loaded,
  };
}

function addAppEffectiveProblem(config: EffectiveConfig, e: AddAppEdit): FactoryDiagnostic | null {
  if (config.policy.autoMerge?.apps?.includes(e.app)) {
    return onboardRefusal(
      'onboard.auto-merge-app',
      FACTORY_YAML,
      `the policy already lists ${e.app} in mergeTiers.autoMerge.apps`,
      'Remove it; onboarding never adds an app to the auto-merge tier.',
    );
  }
  const app = config.apps[e.app];
  const granted = app?.triggers ?? [];
  const want = [...LEVEL_TRIGGERS[e.level]];
  if (
    !app ||
    granted.length !== want.length ||
    !want.every((t) => (granted as readonly string[]).includes(t)) ||
    (config.policy.apps[e.app]?.reviews === 'optional') !== (e.reviews === 'optional') ||
    (config.policy.apps[e.app]?.untested === true) !== (e.level === 1)
  ) {
    return onboardRefusal(
      'onboard.not-one-app',
      FACTORY_YAML,
      'the rendered files would change more than adding one app',
      'Check factory.yaml by hand.',
    );
  }
  return null;
}
