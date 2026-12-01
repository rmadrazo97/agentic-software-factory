// The fourth service page (telemetry "Alerts", decision 39; SEC-3): a `private` raise admitted as
// a new item from an `alert`-triggered run pages operator chat once per item key, naming the app's
// code owners, with fixed fields and links only. The rule is generic: it names no pack, skill or
// script, so no pack path enters the service. Proposed home: `service/src/ops/pages.ts` (request §3).
import { AppNameSchema, WorkItemKeySchema } from '@asf/api';
import { type AlertRaisePage, PAGE_OWNERS_MAX, type PagedKeys } from '../contract.js';

export interface AlertRaiseFacts {
  /** The raising run's trigger (`RUN_TRIGGERS`, with TRG's `alert`). */
  readonly runTrigger: string;
  /** `raise` admission: a new item, or one more occurrence of an open one (no page: it paged already). */
  readonly admitted: 'new' | 'occurrence';
  readonly private: boolean;
  readonly app: string;
  readonly itemKey: string;
  /** From the app's `CODEOWNERS` at the protected head; entries that are not owner names are dropped. */
  readonly codeOwners: readonly string[];
}

/** Item keys already paged: api's `PagedKeys` port (`alert_pages`, one insert-only row per key). */
export type { PagedKeys };

export class MemoryPagedKeys implements PagedKeys {
  readonly #keys = new Set<string>();
  async claim(itemKey: string): Promise<boolean> {
    if (this.#keys.has(itemKey)) return false;
    this.#keys.add(itemKey);
    return true;
  }
}

const OWNER_RE = /^@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99})?$/;

/** The page for this raise, or null when the rule does not apply or the key has paged before. */
export async function alertRaisePage(
  f: AlertRaiseFacts,
  o: { readonly serviceUrl: string; readonly paged: PagedKeys },
): Promise<AlertRaisePage | null> {
  if (f.runTrigger !== 'alert' || !f.private || f.admitted !== 'new') return null;
  if (!AppNameSchema.safeParse(f.app).success || !WorkItemKeySchema.safeParse(f.itemKey).success) return null;
  const base = new URL(o.serviceUrl);
  if (base.protocol !== 'https:' || base.search !== '' || base.hash !== '')
    throw new Error('serviceUrl: https, no query');
  if (!(await o.paged.claim(f.itemKey))) return null;
  const owners = [...new Set(f.codeOwners.filter((x) => OWNER_RE.test(x)))].slice(0, PAGE_OWNERS_MAX);
  const link = `${base.origin}${base.pathname.replace(/\/$/, '')}/items/${f.itemKey}`;
  const who = owners.length === 0 ? 'none listed in CODEOWNERS' : owners.join(' ');
  return Object.freeze({
    kind: 'alert.raise',
    app: f.app,
    itemKey: f.itemKey,
    codeOwners: Object.freeze(owners),
    link,
    text: `Security: an alert run raised a private request on ${f.app} (${f.itemKey}). Code owners: ${who}. ${link}`,
  });
}
