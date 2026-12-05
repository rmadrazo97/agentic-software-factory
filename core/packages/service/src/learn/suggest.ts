// AU-17: rule suggestions (plan-autonomy §3 "It learns": "you approved 6 low-risk getrusty bugfixes:
// add a rule?"). From the run log of the last `SUGGEST_WINDOW_DAYS` days: items a person accepted
// (not a rule, not the service), now merged, with no "changes requested" review on any of their runs,
// grouped by app and route. A group of at least `SUGGEST_MIN_ITEMS` that no `autoAccept` rule already
// covers becomes a suggestion with the exact AU-1 rule (`spec.autoAccept: [{app, routes, requesters,
// expires}]`) and its `.factory/policy.yaml` lines. A suggestion only: the service never writes or
// applies a rule (rules are human-merged code, plan §4.1). Off (no `learn: true`): none.
//
// Never suggested: routes no rule may accept (`onboard`, `program`: §4.3), private, gated (a
// non-member's) and event items, agent-raised items, and items another person asked for (the rule
// generated names `owner` only).
import {
  type ItemRoute,
  type RuleSuggestion,
  RuleSuggestionSchema,
  ruleSnippet,
  SUGGEST_MIN_ITEMS,
  SUGGEST_RULE_DAYS,
  SUGGEST_WINDOW_DAYS,
  type SuggestedRule,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { learnOn } from './record.js';

const DAY_MS = 86_400_000;
/** At most this many accepted items are read per call *(ours)*. */
const ITEMS_MAX = 2_000;
const ROWS_MAX = 50_000;
/** Routes a standing rule may never accept (plan §4.3). */
const NEVER_RULE_ROUTES: readonly ItemRoute[] = ['onboard', 'program'];

export type SuggestDeps = Pick<ServiceContext, 'store' | 'factory' | 'clock' | 'config'>;

/** The applied policy's `autoAccept` rules (AU-1's field), read defensively: app and routes only. */
function ruleCovers(policy: unknown, app: string, route: ItemRoute, now: Date): boolean {
  const rules = (policy as { autoAccept?: unknown } | null)?.autoAccept;
  if (!Array.isArray(rules)) return false;
  return rules.some((r: unknown) => {
    if (typeof r !== 'object' || r === null) return false;
    const x = r as { app?: unknown; routes?: unknown; expires?: unknown };
    if (x.app !== app) return false;
    if (typeof x.expires === 'string' && Date.parse(x.expires) <= now.getTime()) return false;
    return !Array.isArray(x.routes) || x.routes.includes(route);
  });
}

function eligible(item: WorkItem, ownerId: number): boolean {
  if (item.state !== 'merged' || item.route === null || NEVER_RULE_ROUTES.includes(item.route)) return false;
  if (item.gated === true || (item.eventKind ?? null) !== null) return false;
  if (item.raise?.private === true || item.origin === 'agent') return false;
  return item.requesterId === ownerId;
}

/** The suggestions now, most accepted first; `app` narrows to one app. Empty while off. */
export async function ruleSuggestions(d: SuggestDeps, app?: string): Promise<RuleSuggestion[]> {
  if (!learnOn(d)) return [];
  const config = d.factory.current();
  if (!config) return [];
  const now = d.clock.now();
  const rows = await d.store.digestRows({
    from: new Date(now.getTime() - SUGGEST_WINDOW_DAYS * DAY_MS),
    to: new Date(now.getTime() + 1),
    events: ['brief.accepted', 'review.received'],
    limit: ROWS_MAX,
  });
  if (rows.length >= ROWS_MAX) return []; // cut rows: refuse to guess, as the digest does
  const changed = new Set<string>();
  const accepted = new Set<string>();
  for (const r of rows) {
    if (r.workItemId === null) continue;
    if (r.event === 'review.received' && r.data.state === 'changes_requested') changed.add(r.workItemId);
    if (r.event === 'brief.accepted') {
      const data = r.data as { acceptorId: string | null; via?: unknown };
      // A person's accept only: not an event item's service accept, not a standing rule's (AU-1).
      if (data.acceptorId !== null && data.via !== 'rule') accepted.add(r.workItemId);
    }
  }
  const groups = new Map<string, { app: string; route: ItemRoute; n: number }>();
  for (const id of [...accepted].slice(0, ITEMS_MAX)) {
    if (changed.has(id)) continue;
    const item = await d.store.getWorkItem(id);
    if (!item || !eligible(item, d.config.owner.id) || item.route === null) continue;
    if (app !== undefined && item.app !== app) continue;
    if (!Object.hasOwn(config.apps, item.app)) continue;
    const k = `${item.app}\u0000${item.route}`;
    const g = groups.get(k) ?? { app: item.app, route: item.route, n: 0 };
    g.n += 1;
    groups.set(k, g);
  }
  const expires = new Date(now.getTime() + SUGGEST_RULE_DAYS * DAY_MS).toISOString().slice(0, 10);
  const out: RuleSuggestion[] = [];
  for (const g of [...groups.values()].sort(
    (a, b) => b.n - a.n || (a.app < b.app ? -1 : a.app > b.app ? 1 : a.route < b.route ? -1 : 1),
  )) {
    if (g.n < SUGGEST_MIN_ITEMS || ruleCovers(config.policy, g.app, g.route, now)) continue;
    const rule: SuggestedRule = { app: g.app, routes: [g.route], requesters: ['owner'], expires };
    const s = RuleSuggestionSchema.safeParse({
      app: g.app,
      route: g.route,
      accepted: g.n,
      days: SUGGEST_WINDOW_DAYS,
      rule,
      snippet: ruleSnippet(rule),
    });
    if (s.success) out.push(s.data);
    if (out.length >= 50) break;
  }
  return out;
}
