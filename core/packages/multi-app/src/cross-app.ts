// Cross-app items (onboarding §6, decision 21, MAP-3; plan-v1.x MAP "service/src/items/cross-app.ts").
//
// One work item, one plan, linked pull requests. `core:plan` writes the plan as legs in the
// brief: one leg per repo and phase (expand: the provider adds; migrate: consumers move;
// contract: the provider removes), so a person accepting the brief approves exactly which apps are
// written. Each leg is its own run, branch and pull request under its own tier.
//
// MAP-3: the item gets comments only and a person completes it. The service posts fixed-template
// comments that link the legs, marks the tracker item cross-app, and sets "Merged" when every
// leg is merged; it has no way to complete an item (the action type has no such member), and the
// release step only comments on a cross-app key. A closed leg stalls the item: merged legs stay,
// nothing is reverted, no later leg opens, and the item is flagged for a person.
import { ITEM_TRANSITIONS, type ItemState, RepoSchema } from '@asf/api';
import { repoKey } from './apps.js';
import {
  CROSS_APP_PHASES,
  type CrossAppFlag,
  type CrossAppLeg,
  type CrossAppPhase,
  type CrossAppPlan,
  type CrossAppPlanProblem,
  CrossAppPlanSchema,
  type ItemFactsV1x,
  type LegState,
  type MapConfig,
  type ReleaseMarkAction,
} from './contract.js';

// ---- the plan ----

export interface PlanContext {
  config: Pick<MapConfig, 'apps' | 'policy'>;
  /** The app the request named (`work_items.app`). */
  itemApp: string;
  /** The trigger the item runs on (`request` for a person's item). */
  trigger: string;
}

export interface PlanProblem {
  code: CrossAppPlanProblem;
  /** 1-based index of the leg in the plan as written, when the problem is about one leg. */
  leg?: number;
  app?: string;
}

/** A checked leg before it is stored: `seq` fixed, state `planned`. */
export type PlannedLeg = Pick<CrossAppLeg, 'seq' | 'phase' | 'apps' | 'repo'>;

export type PlanCheck = { ok: true; legs: PlannedLeg[] } | { ok: false; problems: PlanProblem[] };

const phaseRank = (p: CrossAppPhase): number => CROSS_APP_PHASES.indexOf(p);

/** The triggers an app allows: `apps.<name>.triggers` if copied, else the Policy's; absent: none. */
export function appTriggers(config: Pick<MapConfig, 'apps' | 'policy'>, app: string): readonly string[] {
  const copied = Object.hasOwn(config.apps, app) ? config.apps[app]?.triggers : undefined;
  if (copied !== undefined) return copied;
  return Object.hasOwn(config.policy.apps, app) ? (config.policy.apps[app]?.triggers ?? []) : [];
}

/**
 * Checks an untrusted plan against the config (at accept, and again before every leg starts:
 * start check `cross-app-plan`). Every problem is returned, not only the first.
 */
export function checkCrossAppPlan(raw: unknown, ctx: PlanContext): PlanCheck {
  const parsed = CrossAppPlanSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: [{ code: 'malformed' }] };
  const plan: CrossAppPlan = parsed.data;
  const problems: PlanProblem[] = [];
  const seen = new Map<string, number>();
  const expandRepos = new Set<string>();
  const shaped: { index: number; phase: CrossAppPhase; apps: string[]; repoKey: string | null }[] = [];

  if (plan.legs.length < 2) problems.push({ code: 'not-cross-app' });
  for (const [i, leg] of plan.legs.entries()) {
    const n = i + 1;
    const apps = [...leg.apps].sort();
    if (new Set(apps).size !== apps.length) problems.push({ code: 'duplicate-app', leg: n });
    const keys = new Set<string>();
    for (const app of new Set(apps)) {
      const entry = Object.hasOwn(ctx.config.apps, app) ? ctx.config.apps[app] : undefined;
      if (!entry) {
        problems.push({ code: 'unknown-app', leg: n, app });
        continue;
      }
      if (!appTriggers(ctx.config, app).includes(ctx.trigger)) {
        problems.push({ code: 'trigger-not-allowed', leg: n, app });
      }
      keys.add(repoKey(entry.repo));
    }
    if (keys.size > 1) problems.push({ code: 'split-repo-leg', leg: n });
    const key = keys.size === 1 ? ([...keys][0] as string) : null;
    if (key !== null) {
      const id = `${key}\n${leg.phase}`;
      if (seen.has(id)) problems.push({ code: 'duplicate-leg', leg: n });
      else seen.set(id, n);
      if (leg.phase === 'expand') expandRepos.add(key);
    }
    shaped.push({ index: n, phase: leg.phase, apps: [...new Set(apps)], repoKey: key });
  }
  for (const s of shaped) {
    if (s.phase === 'contract' && s.repoKey !== null && !expandRepos.has(s.repoKey)) {
      problems.push({ code: 'contract-without-expand', leg: s.index });
    }
  }
  if (!plan.legs.some((l) => l.apps.includes(ctx.itemApp))) {
    problems.push({ code: 'item-app-missing', app: ctx.itemApp });
  }
  if (problems.length > 0) return { ok: false, problems };

  const legs = [...shaped]
    .sort(
      (a, b) =>
        phaseRank(a.phase) - phaseRank(b.phase) ||
        ((a.repoKey as string) < (b.repoKey as string) ? -1 : (a.repoKey as string) > (b.repoKey as string) ? 1 : 0),
    )
    .map(
      (s, i): PlannedLeg => ({
        seq: i + 1,
        phase: s.phase,
        apps: s.apps,
        repo: (ctx.config.apps[s.apps[0] as string] as { repo: CrossAppLeg['repo'] }).repo,
      }),
    );
  return { ok: true, legs };
}

/**
 * Before a stored leg starts: the plan still passes on the current config and the leg's apps
 * still live in the repo it was planned for (start check `cross-app-plan` otherwise).
 */
export function legStillValid(
  plan: unknown,
  ctx: PlanContext,
  leg: Pick<CrossAppLeg, 'seq' | 'repo' | 'apps'>,
): boolean {
  const check = checkCrossAppPlan(plan, ctx);
  if (!check.ok) return false;
  const now = check.legs.find((l) => l.seq === leg.seq);
  return (
    now !== undefined &&
    repoKey(now.repo) === repoKey(leg.repo) &&
    now.apps.length === leg.apps.length &&
    now.apps.every((a, i) => a === leg.apps[i])
  );
}

// ---- legs over time ----

const ENDED_BAD: readonly LegState[] = ['closed', 'refused'];

/**
 * The legs to start now, in seq order *(ours)*: none once any leg is closed or refused (the item
 * is stalled until a person acts); otherwise the planned legs of the first phase that is not
 * fully merged. A later phase opens only when every earlier leg is merged, so a contract pull
 * request never exists before its consumers have moved. Merge order itself is not enforced
 * (onboarding §9): people merge.
 */
export function legsToStart(legs: readonly CrossAppLeg[]): CrossAppLeg[] {
  if (legs.some((l) => ENDED_BAD.includes(l.state))) return [];
  for (const phase of CROSS_APP_PHASES) {
    const inPhase = legs.filter((l) => l.phase === phase);
    if (inPhase.every((l) => l.state === 'merged')) continue;
    return inPhase.filter((l) => l.state === 'planned').sort((a, b) => a.seq - b.seq);
  }
  return [];
}

export interface CrossAppStatus {
  /** The item state the legs add up to. */
  state: ItemState;
  flags: CrossAppFlag[];
}

/**
 * What the legs add up to. All merged: `merged` and flag `complete-me` (a person completes it).
 * A closed leg: `stalled`; a refused leg: `leg-refused`. Never `failed` or `cancelled`: only a
 * person ends a cross-app item, and merged legs stay merged.
 */
export function crossAppStatus(legs: readonly CrossAppLeg[]): CrossAppStatus {
  const flags: CrossAppFlag[] = [];
  if (legs.some((l) => l.state === 'closed')) flags.push('stalled');
  if (legs.some((l) => l.state === 'refused')) flags.push('leg-refused');
  if (legs.length > 0 && legs.every((l) => l.state === 'merged')) {
    return { state: 'merged', flags: ['complete-me'] };
  }
  let state: ItemState;
  if (legs.length === 0 || legs.every((l) => l.state === 'planned')) state = 'queued';
  else if (legs.some((l) => l.state === 'running')) state = 'running';
  else state = 'in_review';
  return { state, flags };
}

/**
 * The item move to make now: the legs' state if `ITEM_TRANSITIONS` allows it from `current`,
 * otherwise none (the store would refuse it, and the item waits for the next leg event).
 */
export function nextItemState(current: ItemState, legs: readonly CrossAppLeg[]): ItemState | null {
  const target = crossAppStatus(legs).state;
  if (target === current) return null;
  return ITEM_TRANSITIONS[current].includes(target) ? target : null;
}

// ---- what the service writes ----

/** Tracker writes for a cross-app item. There is deliberately no `complete` (MAP-3, inv-73). */
export type CrossAppTrackerAction = { kind: 'set-cross-app'; key: string } | { kind: 'set-merged'; key: string };

/**
 * The tracker writes a leg change calls for: `set-cross-app` when the legs are first stored
 * (`before` empty), `set-merged` when the last leg merges. Nothing else, ever.
 */
export function trackerActions(
  key: string,
  before: readonly CrossAppLeg[],
  after: readonly CrossAppLeg[],
): CrossAppTrackerAction[] {
  const out: CrossAppTrackerAction[] = [];
  if (before.length === 0 && after.length > 0) out.push({ kind: 'set-cross-app', key });
  const allMerged = (ls: readonly CrossAppLeg[]) => ls.length > 0 && ls.every((l) => l.state === 'merged');
  if (!allMerged(before) && allMerged(after)) out.push({ kind: 'set-merged', key });
  return out;
}

/**
 * The release step's rule for one key in a production deploy (`packs/kit/ci/release-mark.mjs`
 * mirrors it). An ordinary item reading "Merged" is completed. A cross-app item gets a
 * "released in <app>@<version>" comment while it is open or merged, and is never completed by
 * the step (decision 21). Anything else: no write.
 */
export function releaseMarkAction(facts: Pick<ItemFactsV1x, 'status' | 'crossApp'>): ReleaseMarkAction {
  if (facts.crossApp) return facts.status === 'open' || facts.status === 'merged' ? 'comment' : 'none';
  return facts.status === 'merged' ? 'complete' : 'none';
}

// ---- the linking comment ----

const KEY = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/u;
const APP = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/u;

const LEG_WORDS: Record<LegState, string> = {
  planned: 'not opened yet',
  running: 'in progress',
  open: 'open',
  merged: 'merged',
  closed: 'closed without merging',
  refused: 'ended without a pull request',
};

/**
 * The comment the service posts on every leg's pull request, built from service values only
 * (key, repo names, app names, numbers, fixed words); a value of any other shape throws. It
 * names no closing keyword, so no merge closes anything. The caller stamps it
 * (`postStampedComment`) and posts it again when a leg changes state.
 */
export function crossAppComment(key: string, legs: readonly CrossAppLeg[], thisSeq: number): string {
  if (!KEY.test(key)) throw new Error('crossAppComment: bad key');
  const sorted = [...legs].sort((a, b) => a.seq - b.seq);
  const lines = [
    `Cross-app change ${key}: ${sorted.length} pull requests, one per repo and phase (expand, migrate, contract).`,
    '',
  ];
  for (const l of sorted) {
    if (!RepoSchema.safeParse(l.repo).success) throw new Error('crossAppComment: bad repo');
    if (l.apps.length === 0 || !l.apps.every((a) => APP.test(a))) throw new Error('crossAppComment: bad app');
    if (!Number.isSafeInteger(l.seq) || l.seq < 1) throw new Error('crossAppComment: bad seq');
    if (l.prNumber !== null && (!Number.isSafeInteger(l.prNumber) || l.prNumber < 1)) {
      throw new Error('crossAppComment: bad pull request number');
    }
    const pr = l.prNumber === null ? 'no pull request' : `${l.repo.owner}/${l.repo.name}#${l.prNumber}`;
    const here = l.seq === thisSeq ? ' (this pull request)' : '';
    lines.push(
      `${l.seq}. ${l.phase}: ${l.repo.owner}/${l.repo.name} (${l.apps.join(', ')}), ${pr}, ${LEG_WORDS[l.state]}${here}`,
    );
  }
  const status = crossAppStatus(sorted);
  lines.push('');
  if (status.flags.includes('complete-me')) {
    lines.push(`Every pull request is merged. A person completes ${key} once each app is released.`);
  } else if (status.flags.includes('stalled') || status.flags.includes('leg-refused')) {
    lines.push(
      `${key} is stalled: merged pull requests stay merged and nothing is reverted. A person decides the next step.`,
    );
  } else {
    lines.push(`A later phase opens when every earlier pull request is merged. A person completes ${key}.`);
  }
  return lines.join('\n');
}
