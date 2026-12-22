// AU-1 (docs/poc/plan-autonomy.md §3, §4; issue #20; proposed decision 86): standing accept rules and
// accept from the tracker. The owner writes `spec.autoAccept` rules (and `spec.acceptFromTracker`)
// in the control repo's local policy, an always-human path: no run can widen them (§4.1). The
// service then accepts a matching draft brief on the owner's behalf, or a draft the owner accepted
// on the item's issue, and records the rule and its commit in `brief.accepted` (§4.7).
//
// Pure and shared: the service's accept (`service/src/intake/auto-accept.ts`) and `factory explain`
// (the CLI, which never reads the service) evaluate a brief with the same function, so what explain
// says a rule would accept is what the service accepts. Off when the policy has no rule (absent =
// today's behaviour: every brief waits for `factory accept`).
// AU-16: a rule's `kinds` and `maxRisk` filters.

import type { PersonLevel } from './launch.js';
import { type BriefKind, type RiskLevel, riskWithin } from './risk.js';
import type { ItemRoute } from './states.js';

/**
 * Who asked for an item, as the service records it at intake (`work_items.requester_kind`).
 * - `owner`: the configured owner, from a door with no agent marker, or a tracker issue whose
 *   author the forge records as the owner's account.
 * - `owner-agent`: the owner's request sent from an agent session (the CLI's `CLAUDECODE` or
 *   `CLAUDE_CODE_ENTRYPOINT` marker, or the MCP door). Self-reported: an honesty signal, not a gate
 *   (§4.2); the gate is the rule's scope.
 * - `raised`: an agent-raised item (v0.5, `origin = 'agent'`).
 * - `follow-up`: an item the service made from the owner's comment on an item's issue or pull
 *   request (AU-2).
 * - `level:ship`, `level:build`, `level:propose`: a team member's tracker issue, the level the people
 *   registry gave the forge's record of its author on the poll (a small team: the owner's engineer,
 *   designer, business person). Read again from the forge before a rule accepts (levels change).
 * - `other`: anyone else (a non-member, a bot, an event item, an unknown or unreadable author), and
 *   any request through the remote MCP door's public listener (P6), whoever made it. Never matched
 *   by a rule, so a person accepts it.
 */
export const REQUEST_ORIGINS = [
  'owner',
  'owner-agent',
  'raised',
  'follow-up',
  'level:ship',
  'level:build',
  'level:propose',
  'other',
] as const;
export type RequestOrigin = (typeof REQUEST_ORIGINS)[number];

/**
 * What a rule's `requesters` may name: every origin but `other` (§4.3: never an unknown author) and
 * `level:propose` (a Propose member's request always needs a Build or Ship person's accept).
 */
export const AUTO_ACCEPT_REQUESTERS = [
  'owner',
  'owner-agent',
  'raised',
  'follow-up',
  'level:ship',
  'level:build',
] as const;
export type AutoAcceptRequester = (typeof AUTO_ACCEPT_REQUESTERS)[number];

/** The origin of a team member's item at `level`. */
export function levelOrigin(level: PersonLevel): RequestOrigin {
  return `level:${level}`;
}

/** The person level a `level:<x>` origin names; null for every other origin. */
export function originLevel(origin: RequestOrigin | null): PersonLevel | null {
  if (origin === 'level:ship') return 'ship';
  if (origin === 'level:build') return 'build';
  if (origin === 'level:propose') return 'propose';
  return null;
}

/**
 * The routes a rule may name. `program` and `onboard` never (§4.3): a Program run fans out into
 * items and onboarding writes the control repo, so a person accepts both.
 */
export const AUTO_ACCEPT_ROUTES = ['direct', 'brief', 'spec'] as const;
export type AutoAcceptRoute = (typeof AUTO_ACCEPT_ROUTES)[number];

/** At most this many rules in one policy (ours: a short list the owner can read in one screen). */
export const AUTO_ACCEPT_RULES_MAX = 50;

/** `YYYY-MM-DD`: a rule's last day is the day before (see `ruleExpired`). */
export const AUTO_ACCEPT_EXPIRES_RE = /^\d{4}-\d{2}-\d{2}$/;

/** One standing accept rule, as the policy holds it (`policy.spec.autoAccept[i]`). */
export interface AutoAcceptRule {
  /** The one app the rule covers (a configured app name). */
  app: string;
  routes: AutoAcceptRoute[];
  requesters: AutoAcceptRequester[];
  /** `YYYY-MM-DD` (UTC): from 00:00 that day the rule no longer applies. */
  expires: string;
  // ---- AU-16: optional filters (absent: the rule matches as AU-1 built it) ----
  /** The brief kinds the rule accepts. An unclassified brief never matches a rule that names kinds. */
  kinds?: BriefKind[];
  /** The highest effective risk the rule accepts. An unclassified brief never matches it. */
  maxRisk?: RiskLevel;
  // ---- end AU-16 ----
}

/** The rule that accepted a brief: its index in the effective list and the control-repo commit. */
export interface AcceptRuleRef {
  index: number;
  commit: string;
}

/**
 * Why no rule accepts a brief (the first reason that applies, item before rules). Fixed codes: a
 * log line, `factory explain` and the tests read them; never text from the brief or the item.
 */
export const AUTO_ACCEPT_REFUSALS = [
  'no-rules',
  'onboarding',
  'program',
  'route',
  'cross-app',
  // GH-121 spec 2: a draft that lists network sources waits for a person's accept.
  'network',
  // V1 plan, item 7: an undo waits for a person, who is shown first what goes away.
  'undo',
  // A draft that took something for granted waits for a person, who reads it first.
  'assumptions',
  'questions',
  'private',
  'gated',
  'event',
  'origin-unknown',
  'non-owner',
  'propose-level',
  'evidence',
  'program-child',
  'app-level',
  'no-matching-rule',
] as const;
export type AutoAcceptRefusal = (typeof AUTO_ACCEPT_REFUSALS)[number];

/** The facts of one brief and its item the decision reads. Service facts only: nothing a run wrote. */
export interface AutoAcceptInput {
  app: string;
  /** The draft's route (`brief.body.route`). */
  route: ItemRoute;
  /** Open questions in the draft (`brief.body.questions.length`). */
  questions: number;
  /** True when the draft carries a cross-app plan (`brief.body.crossApp`). */
  crossApp: boolean;
  /**
   * GH-121 spec 2: true when the draft lists network sources (`brief.body.network`). Such a draft is
   * never accepted by a rule: a person accepts the sources on purpose.
   */
  network?: boolean;
  /**
   * V1 plan, item 7: true when the draft is an undo (`brief.body.undo`). Such a draft is never accepted
   * by a rule. Required, so no caller can forget it.
   */
  undo: boolean;
  /**
   * True when the draft lists assumptions (`brief.body.assumptions`). Such a draft is never accepted by
   * a rule. Required, so no caller can forget it.
   */
  assumptions: boolean;
  /** The item's request origin; null when the item was recorded before AU-1 (fail closed). */
  origin: RequestOrigin | null;
  /** A private raised item (`raise.private`). */
  private: boolean;
  /** A polled item no level-holder created (inv-71). */
  gated: boolean;
  /** An `sre` event item (it has its own service accept, decision 50). */
  event: boolean;
  /** A raised item's evidence label: only `checked` may be accepted by a rule. Null otherwise. */
  evidence: 'checked' | 'unverified' | null;
  /** A Program child (an item with a parent that is not a follow-up). */
  programChild: boolean;
  /** The app takes requests (its Policy lists `request`) and is not marked `untested` (level 1). */
  appTakesRequests: boolean;
  // ---- AU-16: the brief's classification (absent or null: unclassified) ----
  /** The brief's kind, as triage gave it. */
  kind?: BriefKind | null;
  /** The brief's effective risk (`effectiveRisk`: the model's risk, raised by the service's floor). */
  risk?: RiskLevel | null;
  // ---- end AU-16 ----
}

export type AutoAcceptDecision = { rule: AutoAcceptRule; index: number } | { refused: AutoAcceptRefusal };

/** True from 00:00 UTC on the rule's `expires` day (and for a date that does not parse: fail closed). */
export function ruleExpired(rule: Pick<AutoAcceptRule, 'expires'>, now: Date): boolean {
  if (!AUTO_ACCEPT_EXPIRES_RE.test(rule.expires)) return true;
  const end = Date.parse(`${rule.expires}T00:00:00Z`);
  return Number.isNaN(end) || now.getTime() >= end;
}

/** A real calendar date in `YYYY-MM-DD` (no 2027-02-30). */
export function isCalendarDate(s: string): boolean {
  if (!AUTO_ACCEPT_EXPIRES_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * The first rule that accepts the brief, or why none does. Pure. The item's exclusions are checked
 * before any rule (§4.3: never onboarding, Program, private, open questions, below level 2,
 * cross-app, a non-owner author, an event item, an unchecked raise), then the rules in order:
 * same app, the route listed, the origin listed, not expired. An unknown origin matches nothing.
 */
export function matchAutoAcceptRule(
  input: AutoAcceptInput,
  rules: readonly AutoAcceptRule[] | undefined,
  now: Date,
): AutoAcceptDecision {
  if (!rules || rules.length === 0) return { refused: 'no-rules' };
  if (input.route === 'onboard') return { refused: 'onboarding' };
  if (input.route === 'program') return { refused: 'program' };
  if (!(AUTO_ACCEPT_ROUTES as readonly string[]).includes(input.route)) return { refused: 'route' };
  if (input.crossApp) return { refused: 'cross-app' };
  if (input.network === true) return { refused: 'network' };
  if (input.undo) return { refused: 'undo' };
  if (input.assumptions) return { refused: 'assumptions' };
  if (input.questions > 0) return { refused: 'questions' };
  if (input.private) return { refused: 'private' };
  if (input.gated) return { refused: 'gated' };
  if (input.event) return { refused: 'event' };
  if (input.origin === null) return { refused: 'origin-unknown' };
  if (input.origin === 'other') return { refused: 'non-owner' };
  if (input.origin === 'level:propose') return { refused: 'propose-level' };
  if (input.origin === 'raised' && input.evidence !== 'checked') return { refused: 'evidence' };
  if (input.programChild) return { refused: 'program-child' };
  if (!input.appTakesRequests) return { refused: 'app-level' };
  for (const [index, rule] of rules.entries()) {
    if (rule.app !== input.app) continue;
    if (!(rule.routes as readonly string[]).includes(input.route)) continue;
    if (!(rule.requesters as readonly string[]).includes(input.origin)) continue;
    if (ruleExpired(rule, now)) continue;
    // AU-16: the filters, each only when the rule names it (unclassified: no match, fail closed).
    if (rule.kinds !== undefined && (input.kind == null || !rule.kinds.includes(input.kind))) continue;
    if (rule.maxRisk !== undefined && !riskWithin(input.risk, rule.maxRisk)) continue;
    return { rule, index };
  }
  return { refused: 'no-matching-rule' };
}

/** The label the owner adds on an item's issue to accept its draft (`acceptFromTracker`). */
export const TRACKER_ACCEPT_LABEL = 'factory:accept';
/** The comment the owner writes on an item's issue to accept its draft: the whole comment, trimmed. */
export const TRACKER_ACCEPT_COMMENT = '/accept';

/**
 * One accept signal on an item's issue, as the tracker reads it from the forge: an owner-looking
 * act is never trusted from text. `actorId` is the forge's numeric user ID of whoever commented or
 * labelled, null when that was no person (a bot, an App, the factory's own App, a deleted account,
 * an unreadable record). The service accepts only when `actorId` is the configured owner's ID and
 * `actorLogin` is the owner's login (case-insensitive), or `actorId` is a person the people registry
 * allows to accept now (Build or Ship), at or after the draft was written.
 */
export interface TrackerAcceptSignal {
  kind: 'comment' | 'label';
  actorId: number | null;
  actorLogin: string | null;
  at: Date;
}

/** The one-line text of an accept by rule or from the tracker (status, review brief). Fixed words. */
export function acceptedViaLine(via: 'rule' | 'tracker', rule?: AcceptRuleRef): string {
  if (via === 'tracker') return 'accepted on the tracker by a forge-verified person allowed to accept';
  if (!rule) return 'accepted by a standing rule';
  return `accepted by standing rule ${rule.index} (policy.autoAccept[${rule.index}]) at control commit ${rule.commit.slice(0, 12)}`;
}
