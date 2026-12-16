// plan-ofs WP7c (§7.6): the onboarding control-repo pull request on an OFS tree, a `proposeEdit([addApp])`
// caller. `publishOnboarding` (`control.ts`) runs every check it runs today (the report, the run,
// the service's tree scan, the history gate, the level, the review mark), then, when the applied
// tree is OFS, hands over here instead of rendering the legacy files. Every check of the legacy
// path is kept and re-pointed at the OFS shapes:
// - the file allowlist: `factory.yaml`, `x-asf/onboarding/<app>/report.md`, `skills/conventions/SKILL.md`
//   and `skills/verify-<app>/SKILL.md` (the writer's declared files for `addApp`, checked again here);
// - `autoMergeKept` (`x-asf.policy.mergeTiers.autoMerge` unchanged, the app not in it), `triggersKept`
//   (inv-77: exactly the level's triggers, no other app moved), `reviewsKept` (decision 75) and
//   `untested` exactly at level 1;
// - the accepted estimate's colour and related apps, exactly (`ofsOnboardAppKept`);
// - inv-26: exactly one app added; the report and drafts free of hidden text; under 400 lines.
// `HANDOVER.md` (outside `.factory/`) is not written on this path: §7.6's allowlist does not list it.
// The pull request goes through the generalised control-PR path (`settings/control-pr.ts`), on the
// same branch (`controlBranch(key, run)`), with the same title and body; the service never merges it.
import { isDeepStrictEqual } from 'node:util';
import {
  type AppReviews,
  type BriefOnboardApp,
  controlBranch,
  type FactoryFormat,
  LEVEL_TRIGGERS,
  type OnboardingRender,
  type OnboardLevelV08,
  type OnboardReport,
  type Repo,
} from '@asf/api';
import {
  CONVENTIONS_SKILL_FILE,
  OFS_TREE_PREFIX,
  onboardingReportFile,
  type ProposedFile,
  proposeEdit,
  verifySkillFile,
} from '@asf/factory';
import { type Forge, type Pr, ProtectedTreeRefused } from '@asf/seams';
import { parse } from 'yaml';
import type { ServiceLogger } from '../context.js';
import { ControlPrBranchMoved, openControlPr } from '../settings/control-pr.js';
import { CONTROL_PR_LINES_MAX, CONVENTIONS_SKILL_PATH, HANDOVER_PATH } from './constants.js';
import { draftFiles } from './drafts.js';
import type { Assessment } from './levels.js';
import { hasHiddenText } from './report.js';

/** What the OFS path needs beyond `ControlPublisherDeps` (wired by `wiring.ts`; absent: legacy only). */
export interface OnboardOfsDeps {
  /** The applied tree's format, read at each publish. */
  format: () => FactoryFormat;
  forge: Pick<Forge, 'readProtectedTree' | 'mirror' | 'listBranches' | 'push' | 'openOrUpdatePR'>;
  scratchRoot?: string;
}

/** The refusals the OFS path raises (a subset of `ONBOARD_REFUSALS`, thrown by the caller's `refuse`). */
export type OfsOnboardRefusal = 'unreadable' | 'render' | 'hidden-text' | 'branch-moved';

export interface OfsOnboardInput {
  controlRepo: Repo;
  run: { id: string; app: string };
  itemKey: string;
  repo: Repo;
  level: OnboardLevelV08;
  report: OnboardReport;
  reviews: AppReviews;
  serviceGaps: OnboardingRender['serviceGaps'];
  secretScan?: OnboardingRender['secretScan'];
  /** v0.8: the service's assessment and step 3's aggregates (null: the v0.5 publisher, no drafts). */
  v08: {
    assessment: Extract<Assessment, { ok: true }>;
    history: Parameters<typeof draftFiles>[0]['facts']['history'];
  } | null;
  /** The accepted estimate's colour and related apps, written into the new entry. Absent: none. */
  onboardApp?: BriefOnboardApp;
  commitMessage: string;
  title: string;
  /** The pull request body, from the full repo paths of its files (the legacy `prBody`). */
  bodyOf: (paths: readonly string[]) => string;
  refuse: (check: OfsOnboardRefusal) => Error;
  /** Throws (`run-ended`) when the run is no longer running. */
  ensureRunning: () => Promise<void>;
  log?: ServiceLogger;
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every app of an OFS `factory.yaml` (`repositories[].x-asf.apps`), or null when it does not parse. */
function appsOf(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const doc: unknown = parse(text);
    if (!isRecord(doc)) return null;
    const out: Record<string, unknown> = {};
    for (const r of Array.isArray(doc.repositories) ? doc.repositories : []) {
      const apps = isRecord(r) && isRecord(r['x-asf']) ? r['x-asf'].apps : undefined;
      if (!isRecord(apps)) continue;
      for (const [k, v] of Object.entries(apps)) {
        if (Object.hasOwn(out, k)) return null;
        out[k] = v;
      }
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * The writer's files, or null when they are not exactly what onboarding may write: `factory.yaml`
 * and the app's report, plus at most the two skill drafts (the OFS `controlFiles`).
 */
export function ofsControlFiles(files: readonly ProposedFile[], app: string): Record<string, string> | null {
  const required = new Set([`${OFS_TREE_PREFIX}factory.yaml`, `${OFS_TREE_PREFIX}${onboardingReportFile(app)}`]);
  const allowed = new Set([
    ...required,
    `${OFS_TREE_PREFIX}${CONVENTIONS_SKILL_FILE}`,
    `${OFS_TREE_PREFIX}${verifySkillFile(app)}`,
  ]);
  const out: Record<string, string> = {};
  for (const f of files) {
    const path = `${OFS_TREE_PREFIX}${f.path}`;
    if (!allowed.has(path) || typeof f.after !== 'string' || f.after.length === 0) return null;
    out[path] = f.after;
  }
  return [...required].every((p) => Object.hasOwn(out, p)) ? out : null;
}

/** `autoMergeKept` on OFS: `x-asf.policy.mergeTiers.autoMerge` is unchanged and does not list the app. */
export function ofsAutoMergeKept(before: string, after: string, app: string): boolean {
  const block = (text: string): { ok: boolean; value: unknown } => {
    try {
      const doc: unknown = parse(text);
      const xa = isRecord(doc) ? doc['x-asf'] : undefined;
      const policy = isRecord(xa) ? xa.policy : undefined;
      const tiers = isRecord(policy) ? policy.mergeTiers : undefined;
      return { ok: true, value: isRecord(tiers) ? tiers.autoMerge : undefined };
    } catch {
      return { ok: false, value: undefined };
    }
  };
  const b = block(before);
  const a = block(after);
  if (!b.ok || !a.ok || !isDeepStrictEqual(b.value, a.value)) return false;
  const apps = isRecord(a.value) ? a.value.apps : undefined;
  return !(Array.isArray(apps) && apps.includes(app));
}

/** inv-26 + inv-77 on OFS: exactly the app added, with exactly its level's triggers; no other app moved. */
export function ofsTriggersKept(before: string, after: string, app: string, level: OnboardLevelV08): boolean {
  const b = appsOf(before);
  const a = appsOf(after);
  if (b === null || a === null || Object.hasOwn(b, app) || !Object.hasOwn(a, app)) return false;
  const others = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== app));
  if (!isDeepStrictEqual(others(b), others(a))) return false;
  const entry = a[app];
  const triggers = isRecord(entry) ? entry.triggers : undefined;
  if (!Array.isArray(triggers) || !triggers.every((t) => typeof t === 'string')) return false;
  const want = LEVEL_TRIGGERS[level];
  return (
    triggers.length === new Set(triggers).size &&
    triggers.length === want.length &&
    triggers.every((t) => (want as readonly string[]).includes(t))
  );
}

/** Level 1 on OFS: the new app has `untested: true` exactly at level 1 (no auto-accept, no auto-merge). */
export function ofsUntestedKept(after: string, app: string, untested: boolean): boolean {
  const entry = appsOf(after)?.[app];
  if (!isRecord(entry)) return false;
  return untested ? entry.untested === true : !Object.hasOwn(entry, 'untested');
}

/** Decision 75 on OFS: the new app has `reviews: optional` exactly when the service read it so. */
export function ofsReviewsKept(after: string, app: string, reviews: AppReviews): boolean {
  const entry = appsOf(after)?.[app];
  if (!isRecord(entry)) return false;
  return reviews === 'optional' ? entry.reviews === 'optional' : !Object.hasOwn(entry, 'reviews');
}

/** The new app has exactly the accepted colour and related apps (absent when the estimate set none). */
export function ofsOnboardAppKept(after: string, app: string, want: BriefOnboardApp | undefined): boolean {
  const entry = appsOf(after)?.[app];
  if (!isRecord(entry)) return false;
  const color = want?.display?.color;
  const display = color === undefined ? undefined : { color };
  const related = want?.related?.length ? want.related : undefined;
  const same = (key: string, v: unknown) =>
    v === undefined ? !Object.hasOwn(entry, key) : isDeepStrictEqual(entry[key], v);
  return same('display', display) && same('related', related);
}

/** Tree path (`skills/...`) of a legacy draft path (`.factory/skills/...`); null outside `.factory/`. */
function treePath(full: string): string | null {
  return full.startsWith(OFS_TREE_PREFIX) ? full.slice(OFS_TREE_PREFIX.length) : null;
}

export async function publishOnboardingOfs(deps: OnboardOfsDeps, i: OfsOnboardInput): Promise<{ pr: Pr }> {
  if (!deps.forge.readProtectedTree) throw i.refuse('unreadable');
  let base: string;
  let tree: Map<string, Uint8Array>;
  try {
    const t = await deps.forge.readProtectedTree(i.controlRepo, OFS_TREE_PREFIX);
    base = t.commit;
    tree = new Map(t.entries.map((e) => [e.path, new Uint8Array(e.bytes)]));
  } catch (e) {
    i.log?.warn('onboard.ofs_unreadable', {
      runId: i.run.id,
      error: e instanceof ProtectedTreeRefused ? e.code : 'forge',
    });
    throw i.refuse('unreadable');
  }

  // Step 5's skill drafts the tree lacks (never `HANDOVER.md`, which is outside `.factory/`).
  let drafts: Record<string, string> = {};
  if (i.v08) {
    const present = new Set<string>([HANDOVER_PATH]);
    if (tree.has(CONVENTIONS_SKILL_FILE)) present.add(CONVENTIONS_SKILL_PATH);
    if (tree.has(verifySkillFile(i.run.app))) present.add(`${OFS_TREE_PREFIX}${verifySkillFile(i.run.app)}`);
    const all = draftFiles({
      app: i.run.app,
      key: i.itemKey,
      report: i.report,
      assessment: i.v08.assessment,
      facts: { app: i.run.app, history: i.v08.history },
      present,
    });
    for (const [full, text] of Object.entries(all)) {
      const p = treePath(full);
      if (p === null) continue;
      drafts[p] = text;
    }
    if (Object.values(drafts).some(hasHiddenText)) throw i.refuse('hidden-text');
  }

  const r = proposeEdit({ files: tree, commit: base, controlRepo: i.controlRepo }, [
    {
      kind: 'addApp',
      app: i.run.app,
      repo: i.repo,
      level: i.level,
      report: i.report,
      key: i.itemKey,
      ...(i.serviceGaps !== undefined ? { serviceGaps: i.serviceGaps } : {}),
      ...(i.reviews === 'optional' ? { reviews: i.reviews } : {}),
      ...(i.secretScan ? { secretScan: i.secretScan } : {}),
      ...(i.onboardApp?.display ? { display: i.onboardApp.display } : {}),
      ...(i.onboardApp?.related ? { related: i.onboardApp.related } : {}),
      ...(Object.keys(drafts).length > 0 ? { drafts } : {}),
    },
  ]);
  if (!r.ok) {
    i.log?.warn('onboard.render_problems', { runId: i.run.id, problems: r.diagnostics.length });
    throw i.refuse(r.diagnostics.some((d) => d.rule === 'onboard.hidden-text') ? 'hidden-text' : 'render');
  }
  drafts = {};
  const files = ofsControlFiles(r.files, i.run.app);
  if (!files) throw i.refuse('render');
  const factoryPath = `${OFS_TREE_PREFIX}factory.yaml`;
  const before = new TextDecoder().decode(tree.get('factory.yaml') ?? new Uint8Array());
  const after = files[factoryPath] ?? '';
  if (!ofsAutoMergeKept(before, after, i.run.app)) throw i.refuse('render');
  if (!ofsTriggersKept(before, after, i.run.app, i.level)) throw i.refuse('render');
  if (!ofsReviewsKept(after, i.run.app, i.reviews)) throw i.refuse('render');
  if (!ofsUntestedKept(after, i.run.app, i.level === 1)) throw i.refuse('render');
  if (!ofsOnboardAppKept(after, i.run.app, i.onboardApp)) throw i.refuse('render');
  const reportText = files[`${OFS_TREE_PREFIX}${onboardingReportFile(i.run.app)}`] ?? '';
  if (hasHiddenText(reportText)) throw i.refuse('hidden-text');
  const service = Object.entries(files)
    .filter(([p]) => p !== factoryPath)
    .map(([, t]) => t);
  const lines = service.reduce((n, t) => n + t.split('\n').length, 0);
  if (i.v08 && lines > CONTROL_PR_LINES_MAX) throw i.refuse('render');

  try {
    return await openControlPr(
      { forge: deps.forge, ...(deps.scratchRoot ? { scratchRoot: deps.scratchRoot } : {}) },
      {
        repo: i.controlRepo,
        parent: base,
        files,
        message: i.commitMessage,
        branch: controlBranch(i.itemKey, i.run.id),
        title: i.title,
        body: i.bodyOf(Object.keys(files)),
        check: i.ensureRunning,
      },
    );
  } catch (e) {
    if (e instanceof ControlPrBranchMoved) throw i.refuse('branch-moved');
    throw e;
  }
}
