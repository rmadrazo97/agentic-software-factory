// The fourth service page (telemetry "Alerts", decision 39; SEC-3): a `private` raise admitted as
// a new item from an `alert`-triggered run pages operator chat once per item key, naming the app's
// code owners, with fixed fields and links only. The rule is generic: it names no pack, skill or
// script, so no pack path enters the service. Proposed home: `service/src/ops/pages.ts` (request §3).
// v0.8 agentic defence (VS-2, inv-91): a log-watch raise's page also links the rule's `dashboard`
// from the person-merged `rules.yaml` (never a link from the alert), and our own destination gets
// only `{kind, count}` (`oursCountPages`): no app, item, owner or link.
import {
  AppNameSchema,
  COUNT_ONLY_PAGE_KINDS,
  type CountOnlyPageKind,
  type OursCountPage,
  OursCountPageSchema,
  type PageKind,
  WorkItemKeySchema,
} from '@asf/api';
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
  /**
   * v0.8 log watch: the fired rule's `dashboard` from `rules.yaml` at the protected commit (https,
   * `LogRulesSchema`). Absent for a script-monitor raise. Anything but a plain https URL is dropped.
   */
  readonly dashboard?: string;
}

/** The page, and for a log-watch raise the rule's dashboard it links. */
export type AlertRaisePageOut = AlertRaisePage & { readonly dashboard?: string };

const DASHBOARD_MAX = 500;

/** A plain https URL with no credentials, whitespace or control character, or null. */
function dashboardOf(raw: string | undefined): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  if (raw === undefined || raw.length > DASHBOARD_MAX || /[\s\u0000-\u001f\u007f-\u009f]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '') return null;
  return u.href;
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
): Promise<AlertRaisePageOut | null> {
  if (f.runTrigger !== 'alert' || !f.private || f.admitted !== 'new') return null;
  if (!AppNameSchema.safeParse(f.app).success || !WorkItemKeySchema.safeParse(f.itemKey).success) return null;
  const base = new URL(o.serviceUrl);
  if (base.protocol !== 'https:' || base.search !== '' || base.hash !== '')
    throw new Error('serviceUrl: https, no query');
  if (!(await o.paged.claim(f.itemKey))) return null;
  const owners = [...new Set(f.codeOwners.filter((x) => OWNER_RE.test(x)))].slice(0, PAGE_OWNERS_MAX);
  const link = `${base.origin}${base.pathname.replace(/\/$/, '')}/items/${f.itemKey}`;
  const who = owners.length === 0 ? 'none listed in CODEOWNERS' : owners.join(' ');
  const dashboard = dashboardOf(f.dashboard);
  const text = `Security: an alert run raised a private request on ${f.app} (${f.itemKey}). Code owners: ${who}. ${link}`;
  return Object.freeze({
    kind: 'alert.raise',
    app: f.app,
    itemKey: f.itemKey,
    codeOwners: Object.freeze(owners),
    link,
    ...(dashboard === null ? { text } : { dashboard, text: `${text} Dashboard: ${dashboard}` }),
  });
}

/**
 * What our own destination receives for the pages sent to clients (decision 62, inv-91): for each
 * count-only kind (`alert.raise`, `security.fix`), the kind and how many, nothing else. Other kinds
 * are not this function's; they are left out.
 */
export function oursCountPages(pages: readonly { readonly kind: PageKind }[]): OursCountPage[] {
  const counts = new Map<CountOnlyPageKind, number>();
  for (const p of pages) {
    const k = (COUNT_ONLY_PAGE_KINDS as readonly PageKind[]).includes(p.kind) ? (p.kind as CountOnlyPageKind) : null;
    if (k !== null) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return COUNT_ONLY_PAGE_KINDS.flatMap((kind) => {
    const count = counts.get(kind) ?? 0;
    return count === 0 ? [] : [OursCountPageSchema.parse({ kind, count })];
  });
}
