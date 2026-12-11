// The external status view (CHT-4, decisions 52 and 64; plan path `service/src/external/status.ts`).
// An external agent a person registered reads, for every item, its key and one of six words, and
// for a failed item one fixed reason category. Never a title, brief, question, name, login, app,
// path, log or code: the output type has no field for them, the reason category comes out of a
// closed table keyed by the reason code (a value not in the table reads the fallback, never
// itself), and the schema parse at the end drops anything else. Served on the MCP door only
// (external agents use MCP), to a registered agent whose per-agent switch is on; none registered
// means the view is served to no one.
import type { ItemState, RunReason } from '@asf/api';
import {
  type ExternalAgentRegistry,
  type ExternalStatusView,
  ExternalStatusViewSchema,
  type FailedReason,
  type StatusWord,
} from './contract.js';

/**
 * The service's item row, as far as this view reads it: the key, the state and the reason code,
 * nothing else. Any other field a caller passes is never read.
 */
export interface ExternalItemInput {
  key: string;
  state: ItemState;
  /** True once a person accepted the brief (`brief.status = 'accepted'` for the item). */
  accepted: boolean;
  /**
   * Why the item ended (`WorkItem.reason`: the failed run's reason, or a failed triage's). A code;
   * read only as a key of `FAILED_REASON_OF`. Absent or null: the fallback category.
   */
  reason?: RunReason | null;
}

/**
 * Decision 64's closed table *(ours: the rows)*: every run reason → the one category an outsider
 * sees. `Record<RunReason, …>`, so a new reason code fails the build until it has a row.
 */
export const FAILED_REASON_OF: Readonly<Record<RunReason, FailedReason>> = Object.freeze({
  checks: 'checks did not pass',
  'ci-check': 'checks did not pass',
  limit: 'over limit',
  budget: 'over limit',
  preflight: 'could not start',
  sandbox: 'could not start',
  'isolation-unavailable': 'could not start',
  'route-changed': 'could not start',
  harness: 'could not finish',
  interrupted: 'could not finish',
  'proxy-lost': 'could not finish',
  // GH-105: a build step that changed no files, with its reason on the run's own log.
  'no-change': 'could not finish',
  'blocked-prerequisite': 'could not finish',
  'forbidden-path': 'needs a person',
  // autonomy AU-3: a change request past the review fix budget (handed over, or failed).
  review: 'needs a person',
  'hidden-text': 'needs a person',
  expired: 'needs a person',
  killed: 'needs a person',
  closed: 'needs a person',
});

/** No reason, or one not in the table: the least specific category (fails closed to a fixed word). */
export const FAILED_REASON_FALLBACK: FailedReason = 'needs a person';

/** The fixed category for a failed item's reason code; never the code or any text it carries. */
export function failedReason(reason: unknown): FailedReason {
  return typeof reason === 'string' && Object.hasOwn(FAILED_REASON_OF, reason)
    ? FAILED_REASON_OF[reason as RunReason]
    : FAILED_REASON_FALLBACK;
}

/**
 * Item state → the word *(ours: the mapping)*. Before accept, `queued` (waiting for a person);
 * accepted and working, `accepted`; a pull request open, `in review`; merged, `done`; closed or
 * cancelled without a merge, `declined`; failed, `failed` (decision 64, with `failedReason`). A
 * failed item can be retried and then reads `accepted` again.
 */
export function statusWord(state: ItemState, accepted: boolean): StatusWord {
  switch (state) {
    case 'created':
    case 'triaged':
      return accepted ? 'accepted' : 'queued';
    case 'queued':
    case 'running':
      return accepted ? 'accepted' : 'queued';
    case 'in_review':
      return 'in review';
    case 'merged':
      return 'done';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'declined';
  }
}

type ExternalItem = ExternalStatusView['items'][number];

/** One item as an outsider sees it: built field by field, from the key, the state and the code. */
export function externalItem(i: ExternalItemInput): ExternalItem {
  const word = statusWord(i.state, i.accepted);
  return word === 'failed' ? { key: i.key, word, reason: failedReason(i.reason) } : { key: i.key, word };
}

export type ExternalStatusRefusal = 'unregistered' | 'switched-off';

export async function externalStatus(
  agentId: string,
  registry: ExternalAgentRegistry,
  items: readonly ExternalItemInput[],
): Promise<{ ok: true; view: ExternalStatusView } | { ok: false; reason: ExternalStatusRefusal }> {
  const agent = await registry.get(agentId);
  if (agent === null) return { ok: false, reason: 'unregistered' };
  if (agent.statusView !== true) return { ok: false, reason: 'switched-off' };
  const view = {
    view: 'external' as const,
    items: items.slice(0, 500).map(externalItem),
  };
  // Strict parse: a key that is not a key, or any extra field, fails here rather than leaking.
  return { ok: true, view: ExternalStatusViewSchema.parse(view) };
}

/** A fixed registry, for tests and for a deployment that lists its agents in config. */
export function staticAgentRegistry(entries: Readonly<Record<string, { statusView: boolean }>>): ExternalAgentRegistry {
  return {
    async get(agentId) {
      return Object.hasOwn(entries, agentId) ? { statusView: entries[agentId]?.statusView === true } : null;
    },
  };
}
