// AU-17 (docs/poc/plan-autonomy.md §3 "It learns"; owner, 2026-12-05: "keep growing and learning
// about my interactions"). Fixed-field lessons per app, the curator's `context/lessons.md` proposal,
// and the rule suggestions the digest and `factory needs-you` show. Switch: `policy.spec.learn: true`
// (absent or false: nothing is recorded, proposed or suggested; X-1).
//
// The line (§4.5, "comments are data"): a lesson is codes, a coarse area, numbers, an item key and
// dates. No text from a comment, review, issue, finding or file ever reaches a lesson, so none can
// reach `context/lessons.md` or a step through it. Every field below is an enum, a fixed-charset
// token or a number; the store's CHECKs refuse anything else.
import { z } from 'zod';
import { AppNameSchema, WORK_ITEM_KEY_RE } from './ids.js';
import {
  ALWAYS_HUMAN_PATHS,
  forbiddenClass,
  isCheckConfigPath,
  matchAny,
  neverAutoMergeClass,
  pathSegments,
} from './paths.js';
import { isTestPath } from './review-agent.js';
import { ITEM_ROUTES, type ItemRoute } from './states.js';

/** Where a lesson came from. */
export const LESSON_SOURCES = ['change-request', 'declined', 'review-finding', 'follow-up'] as const;
export type LessonSource = (typeof LESSON_SOURCES)[number];

/**
 * A lesson's category. A review finding's category is one of the first ten (anything else is
 * `other`); the owner's change request, a declined pull request and a follow-up carry their own.
 */
export const LESSON_CATEGORIES = [
  'correctness',
  'tests',
  'security',
  'performance',
  'style',
  'docs',
  'dependencies',
  'check-weakening',
  'scope',
  'other',
  'change-request',
  'declined-pr',
  'follow-up',
] as const;
export type LessonCategory = (typeof LESSON_CATEGORIES)[number];
/** The finding categories: the review agent's (`REVIEW_FINDING_CATEGORIES`; a test holds them equal). */
export const FINDING_CATEGORIES: readonly LessonCategory[] = LESSON_CATEGORIES.slice(0, 10);

export const LESSON_SEVERITIES = ['high', 'medium', 'low', 'info'] as const;
export type LessonSeverity = (typeof LESSON_SEVERITIES)[number];

/** A lesson is kept this long, then the retention sweep deletes it *(ours)*. */
export const LESSON_TTL_DAYS = 90;
/** The rule suggestions' window. */
export const SUGGEST_WINDOW_DAYS = 30;
/** At least this many clean accepted items of one app and route before a rule is suggested *(ours)*. */
export const SUGGEST_MIN_ITEMS = 5;
/** A suggested rule's `expires`, this many days from today *(ours)*. */
export const SUGGEST_RULE_DAYS = 90;
/** `context/lessons.md`: at most this many lines (plan AU-17). */
export const LESSONS_MAX_LINES = 40;
/** The most frequent lessons listed first (plan AU-17). */
export const LESSONS_TOP = 5;
/** One lessons proposal per app per this many days at most (the curator's lane cron is weekly). */
export const LESSONS_PROPOSAL_EVERY_DAYS = 7;

/** An area token: a path class, or a top folder name in this charset; anything else is `other`. */
export const LESSON_AREA_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
/** A lesson's dedupe key (one lesson per source event): codes, IDs and SHAs only. */
export const LESSON_DEDUPE_RE = /^[a-z0-9][a-z0-9:._-]{0,159}$/;

/** One lesson to record. */
export interface LessonInput {
  app: string;
  source: LessonSource;
  category: LessonCategory;
  area: string;
  severity: LessonSeverity | null;
  route: ItemRoute | null;
  itemKey: string | null;
  /** How many occurrences this one row stands for (a run's findings of one group). */
  count: number;
  /** One row per source event: the second record of the same key is a no-op. */
  dedupe: string;
  at: Date;
}

/** The lessons of one app grouped by their fixed fields, as the curator and its tests read them. */
export interface LessonAggregate {
  source: LessonSource;
  category: LessonCategory;
  area: string;
  severity: LessonSeverity | null;
  route: ItemRoute | null;
  count: number;
  /** Distinct items behind the count. */
  items: number;
  first: Date;
  last: Date;
}

export const LESSON_PROPOSAL_STATES = ['open', 'declined', 'merged'] as const;
export type LessonProposalState = (typeof LESSON_PROPOSAL_STATES)[number];

/** One `context/lessons.md` proposal, keyed by its content: a declined one is never proposed again. */
export interface LessonProposal {
  app: string;
  /** `les-<16 hex>`: a hash of the repo, the path and the file's content. */
  id: string;
  prNumber: number;
  state: LessonProposalState;
  createdAt: Date;
}

/** AU-17's store port (`PgStore.lessons`; migration `20261209000000011_learn.sql`). Empty while off. */
export interface LessonStore {
  /** Records one lesson; false when its dedupe key was recorded before (nothing written). */
  record(i: LessonInput): Promise<boolean>;
  /** The app's lessons not yet expired at `now`, grouped (most first). */
  aggregate(app: string, now: Date): Promise<LessonAggregate[]>;
  /** Deletes lessons expired at `now` (and, as a backstop, any older than the run log keeps). */
  deleteExpired(now: Date): Promise<number>;
  /** The app's lessons proposals, newest first. */
  proposals(app: string): Promise<LessonProposal[]>;
  /** Records a proposal once its pull request is open; false when the ID was proposed before. */
  addProposal(i: { app: string; id: string; prNumber: number; at: Date }): Promise<boolean>;
  /** Moves an open proposal to `declined` or `merged` (both final). */
  closeProposal(i: { app: string; id: string; state: Exclude<LessonProposalState, 'open'> }): Promise<void>;
}

/** A finding's category as a lesson's: one of the finding categories, else `other`. */
export function findingCategory(v: unknown): LessonCategory {
  return typeof v === 'string' && (FINDING_CATEGORIES as readonly string[]).includes(v)
    ? (v as LessonCategory)
    : 'other';
}

/** A severity, or null for anything else. */
export function lessonSeverity(v: unknown): LessonSeverity | null {
  return typeof v === 'string' && (LESSON_SEVERITIES as readonly string[]).includes(v) ? (v as LessonSeverity) : null;
}

/** A route, or null for anything else. */
export function lessonRoute(v: unknown): ItemRoute | null {
  return typeof v === 'string' && (ITEM_ROUTES as readonly string[]).includes(v) ? (v as ItemRoute) : null;
}

/** An item key, or null for anything else. */
export function lessonItemKey(v: unknown): string | null {
  return typeof v === 'string' && WORK_ITEM_KEY_RE.test(v) ? v : null;
}

/**
 * A path's coarse area, from the path alone (never the file's text): its forbidden class, its
 * always-human class, its never-auto-merge class (`instruction`, `dependency-manifest`, …), else
 * its app-relative top folder when that is a plain lower-case name, else `root` for a top-level
 * file, else `other`. `appRoot` (MAP) is stripped first.
 *
 * AU fixes S-L7: with `changed` (the pull request's changed paths, from the forge), a top folder is
 * kept only when a changed path has the same top folder (app-relative); else `other`. A path a model
 * wrote (a review finding's `file`) cannot carry a word of its own into a lesson as a folder name.
 */
export function lessonArea(path: unknown, appRoot = '', changed?: readonly string[]): string {
  if (typeof path !== 'string' || path === '' || path.length > 1024) return 'other';
  const rel = (q: string): string => {
    const s = q.replace(/^\.?\/+/, '');
    return appRoot !== '' && s.startsWith(`${appRoot}/`) ? s.slice(appRoot.length + 1) : s;
  };
  const p = rel(path);
  if (forbiddenClass(p, []) !== null) return 'forbidden';
  if (matchAny(ALWAYS_HUMAN_PATHS, p)) return 'always-human';
  const cls = neverAutoMergeClass(p);
  if (cls !== null) return cls;
  const parts = p.split('/');
  if (parts.length === 1) return 'root';
  const top = (parts[0] ?? '').toLowerCase();
  if (!LESSON_AREA_RE.test(top)) return 'other';
  if (changed !== undefined) {
    const seen = changed.some((c) => {
      if (typeof c !== 'string') return false;
      const segs = rel(c).split('/');
      return segs.length > 1 && (segs[0] ?? '').toLowerCase() === top;
    });
    if (!seen) return 'other';
  }
  return top;
}

/**
 * AU fixes C-M3: a review finding's category: the one it names when that is a finding category,
 * else one derived from its file's path class (AU-6): `check-config` is `check-weakening`, a test
 * path `tests`, a dependency manifest `dependencies`, a Markdown or text document `docs`; else `other`.
 */
export function findingCategoryOf(f: { readonly category?: unknown; readonly file?: unknown }): LessonCategory {
  if (typeof f.category === 'string' && (FINDING_CATEGORIES as readonly string[]).includes(f.category)) {
    return f.category as LessonCategory;
  }
  const file = typeof f.file === 'string' && f.file.length <= 1024 ? f.file.replace(/^\.?\/+/, '') : '';
  if (file === '' || pathSegments(file) === null) return 'other';
  if (isCheckConfigPath(file)) return 'check-weakening';
  if (isTestPath(file)) return 'tests';
  if (neverAutoMergeClass(file) === 'dependency-manifest') return 'dependencies';
  if (/\.(?:md|mdx|markdown|rst|adoc|txt)$/i.test(file) || /^docs?\//i.test(file)) return 'docs';
  return 'other';
}

/** The most common area of a set of paths (ties: the first in order), `any` for none. */
export function dominantArea(paths: readonly string[], appRoot = ''): string {
  const counts = new Map<string, number>();
  for (const p of paths) {
    const a = lessonArea(p, appRoot);
    counts.set(a, (counts.get(a) ?? 0) + 1);
  }
  let best = 'any';
  let n = 0;
  for (const [a, c] of [...counts.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    if (c > n) {
      best = a;
      n = c;
    }
  }
  return best;
}

// ---- rule suggestions (the optional action `learnSuggestions`) ----

/** AU-1's `autoAccept` rule shape, as a suggestion generates it. Never applied by the service. */
export const SuggestedRuleSchema = z
  .object({
    app: AppNameSchema,
    routes: z.array(z.enum(ITEM_ROUTES)).min(1).max(ITEM_ROUTES.length),
    requesters: z.array(z.literal('owner')).length(1),
    expires: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();
export type SuggestedRule = z.infer<typeof SuggestedRuleSchema>;

export const RuleSuggestionSchema = z
  .object({
    app: AppNameSchema,
    route: z.enum(ITEM_ROUTES),
    /** Accepted items of this app and route in the window: merged, no changes requested, not closed. */
    accepted: z.number().int().positive(),
    days: z.literal(SUGGEST_WINDOW_DAYS),
    rule: SuggestedRuleSchema,
    /** The exact `.factory/policy.yaml` lines to add (`ruleSnippet`): fixed text and the rule's values. */
    snippet: z.string().max(400),
  })
  .strict();
export type RuleSuggestion = z.infer<typeof RuleSuggestionSchema>;

export const LearnSuggestionsInputSchema = z.object({ app: AppNameSchema.optional() }).strict();
export const LearnSuggestionsOutputSchema = z.object({ suggestions: z.array(RuleSuggestionSchema).max(50) }).strict();
export type LearnSuggestions = z.infer<typeof LearnSuggestionsOutputSchema>;

/** The `.factory/policy.yaml` lines for one suggested rule (AU-1's `spec.autoAccept` entry). */
export function ruleSnippet(r: SuggestedRule): string {
  return [
    'spec:',
    '  autoAccept:',
    `    - app: ${r.app}`,
    `      routes: [${r.routes.join(', ')}]`,
    `      requesters: [${r.requesters.join(', ')}]`,
    `      expires: ${r.expires}`,
  ].join('\n');
}

/** The one line a door shows for a suggestion. */
export function suggestionLine(s: Pick<RuleSuggestion, 'accepted' | 'route' | 'app' | 'days'>): string {
  return `You accepted ${s.accepted} ${s.route} items on ${s.app} in ${s.days} days with no changes requested — add a standing rule?`;
}

/** The doors' block for a list of suggestions (empty: nothing). */
export function renderSuggestions(list: readonly RuleSuggestion[]): string {
  if (list.length === 0) return '';
  const out = ['', 'Rule suggestions (not applied: add the lines to .factory/policy.yaml and merge it yourself):'];
  for (const s of list) {
    out.push(`  ${suggestionLine(s)}`);
    for (const l of s.snippet.split('\n')) out.push(`    ${l}`);
  }
  return out.join('\n');
}
