// Pages (plan-v0.8 3.1, inv-83, inv-84): the three `ERROR` cases of the export (isolation
// unavailable, a tamper signal, the export failing) and `patch.stale` go to two destinations, ours
// and the client's contact. Each is an outbound, write-only webhook: one `POST` of fixed text, no
// redirect followed, the answer's body never read, nothing ever fetched from it. Both are tried on
// every page, each with its own timeout, so one destination down never stops the other; each try
// is one `page.sent {kind, destination, ok}` row.
//
// "An `ERROR` page is sent only after the service has stopped the run": pages come from run-log
// rows (`createPageWatcher`), and each paging row is written by the code that has already stopped
// the run: `run.start_refused` (`sandbox-refused`: the run never started), `sandbox.reaped` and
// `proxy.lost` (the sandbox destroyed, the harness killed), `export.failed` (no run). The rows are
// classified by the export's own rules (`exportRuleFor`, `eventLevel`): an event span at `ERROR`.
//
// A destination's `file` (optional) holds its secret webhook URL (a chat webhook's secret is its
// path); `url` names the same origin, so the config holds no secret (*ours*). The text holds the
// kind, the time and numbers only.
import { readFile } from 'node:fs/promises';
import {
  COUNT_ONLY_PAGE_KINDS,
  type DeployPages,
  eventLevel,
  exportRuleFor,
  OursCountPageSchema,
  PAGE_DESTINATIONS,
  PAGE_KINDS,
  type PageDestination,
  type PagedKeys,
  type PageKind,
  type RunLogEntry,
  type Store,
} from '@asf/api';
import type { ServiceLogger } from '../context.js';

export const PAGE_TIMEOUT_MS = 10_000;
/** A kind already paged within this window is not paged again (a failing export ticks every minute). */
export const PAGE_REPEAT_MS = 30 * 60_000;

export interface PageDetail {
  component?: string;
  ageDays?: number;
  /**
   * v0.8 agentic defence: the client's line of an `alert.raise` or `security.fix` page (fixed
   * words, the app, the item key and, for `alert.raise`, the rule's person-merged dashboard link).
   * It goes to the client only; ours gets `{kind, count}` (review A4, inv-91).
   */
  text?: string;
}

export interface PagerDeps {
  /** `DeployConfig.pages`; absent: every try fails (`ok: false`), recorded, never silent. */
  pages: DeployPages | undefined;
  store: Pick<Store, 'appendLog'>;
  now: () => Date;
  log: ServiceLogger;
  fetch?: typeof fetch;
  readSecret?: (path: string) => Promise<Buffer>;
  timeoutMs?: number;
}

export interface Pager {
  /** Sends one page to both destinations; resolves with each one's result. Never throws. */
  page(kind: PageKind, detail?: PageDetail): Promise<Record<PageDestination, boolean>>;
}

/** The page's text: fixed words, the kind, the time, numbers. */
export function pageText(kind: PageKind, at: Date, detail: PageDetail = {}): string {
  const when = at.toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (kind === 'patch.stale') {
    const comp = detail.component === 'pack' ? 'pack' : 'image';
    return `Factory page: patch.stale (${comp}, offered ${detail.ageDays ?? '?'} days ago) at ${when}.`;
  }
  // v0.8 agentic defence: these stop nothing; without a line of their own, the generic one.
  if (kind === 'alert.raise' || kind === 'security.fix') return detail.text ?? `Factory page: ${kind} at ${when}.`;
  return `Factory page: ${kind} at ${when}. The service has stopped the affected run.`;
}

/** The URL to post to: the secret one from `file` when given (same origin as `url`), else `url`. */
async function target(
  dest: { url: string; file?: string | undefined },
  readSecret: (p: string) => Promise<Buffer>,
): Promise<URL | null> {
  const named = new URL(dest.url);
  if (dest.file === undefined) return named;
  try {
    const u = new URL((await readSecret(dest.file)).toString('utf8').trim());
    return u.protocol === 'https:' && u.origin === named.origin && !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
}

export function createPager(d: PagerDeps): Pager {
  const doFetch = d.fetch ?? fetch;
  const readSecret = d.readSecret ?? ((p: string) => readFile(p));
  const timeoutMs = d.timeoutMs ?? PAGE_TIMEOUT_MS;

  async function send(dest: PageDestination, body: string): Promise<boolean> {
    const conf = d.pages?.[dest];
    if (!conf) return false;
    const url = await target(conf, readSecret);
    if (url === null) return false;
    try {
      const res = await doFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      // Write-only: the answer's body is never read.
      await res.body?.cancel().catch(() => undefined);
      return res.ok;
    } catch {
      return false;
    }
  }

  return {
    async page(kind, detail = {}) {
      const at = d.now();
      const text = pageText(kind, at, detail);
      const countOnly = (COUNT_ONLY_PAGE_KINDS as readonly PageKind[]).includes(kind);
      // Review A4 (inv-91): ours learns the kind and a count only; the client the line, unfurling off.
      const bodies: Record<PageDestination, string> = countOnly
        ? {
            ours: JSON.stringify(OursCountPageSchema.parse({ kind, count: 1 })),
            client: JSON.stringify({ text, kind, at: at.toISOString(), unfurl_links: false, unfurl_media: false }),
          }
        : {
            ours: JSON.stringify({ text, kind, at: at.toISOString() }),
            client: JSON.stringify({ text, kind, at: at.toISOString() }),
          };
      const results = await Promise.all(PAGE_DESTINATIONS.map((dest) => send(dest, bodies[dest])));
      const out = { ours: results[0] === true, client: results[1] === true };
      for (const destination of PAGE_DESTINATIONS) {
        const ok = out[destination];
        if (!ok) d.log.error('ops.page_failed', { kind, destination });
        await d.store
          .appendLog({
            event: 'page.sent',
            data: { kind, destination, ok },
            workItemId: null,
            runId: null,
            stepId: null,
            decision: ok ? 'ok' : 'failed',
            reason: null,
            actor: 'service',
          })
          .catch(() => d.log.error('ops.page_unrecorded', { kind, destination }));
      }
      return out;
    },
  };
}

/** The page a run-log row calls for, or null. */
export function pageKindOf(row: Pick<RunLogEntry, 'event' | 'data' | 'decision'>): PageKind | null {
  if (row.event === 'export.failed') return 'export.failed';
  if (row.event === 'patch.stale') return 'patch.stale';
  const rule = exportRuleFor(row.event, row.data as Readonly<Record<string, unknown>>);
  if (rule === null || rule.span !== 'event') return null;
  const fixed: Record<string, unknown> = {};
  for (const [k, src] of Object.entries(rule.extras)) if (src && 'value' in src) fixed[k] = src.value;
  if (eventLevel(rule.event, undefined, fixed).level !== 'ERROR') return null;
  return (PAGE_KINDS as readonly string[]).includes(rule.event) ? (rule.event as PageKind) : null;
}

export interface PageWatcherDeps {
  store: Pick<Store, 'listLog' | 'exportBacklog'>;
  pager: Pager;
  now: () => Date;
  log: ServiceLogger;
  /** v0.8 agentic defence: the `alert.raise` and `security.fix` pages; absent: neither is sent. */
  defence?: DefencePageDeps;
}

/** What the defence pages read (VS-6). Each page is claimed once per item key (`PagedKeys`). */
export interface DefencePageDeps {
  store: Pick<Store, 'getRun' | 'getWorkItem'>;
  pagedKeys: PagedKeys;
  /** The fired rule of an alert run, by the alert store: `{app, rule}`; null: none. */
  alertRule(runId: string): Promise<{ app: string; rule: string } | null>;
  /** The rule's `dashboard` from `rules.yaml` at the protected head (person-merged); null: none. */
  dashboard(app: string, rule: string): Promise<string | null>;
}

/** A plain https URL with no credentials or space, or null (never a link from the alert). */
export function safeDashboard(raw: string | null): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  if (raw === null || raw.length > 500 || /[\s\u0000-\u001f\u007f-\u009f]/.test(raw)) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

/** Call 7: the one page of a malicious-package (`MAL-`) report on an app's item. */
export function maliciousPageText(app: string, key: string): string {
  return `Security: possible compromise on ${app} (${key}): a malicious-package report names one of its dependencies. Rotate CI secrets now.`;
}

/** The defence page a log row calls for, with its client line, or null (VS-6; call 4, call 7). */
export async function defencePageOf(
  d: DefencePageDeps,
  row: Pick<RunLogEntry, 'event' | 'data' | 'runId' | 'workItemId' | 'decision'>,
): Promise<{ kind: PageKind; text: string } | null> {
  const data = (row.data ?? {}) as Record<string, unknown>;
  const itemOf = async () => (row.workItemId ? await d.store.getWorkItem(row.workItemId) : null);
  // A private raise admitted as a new item from an `alert` run (SEC-3, inv-91).
  if (row.event === 'raise.admitted' && data.private === true && data.occurrence === false && row.runId) {
    const run = await d.store.getRun(row.runId);
    if (run?.trigger !== 'alert') return null;
    const item = await itemOf();
    if (!item || !(await d.pagedKeys.claim(item.key))) return null;
    const fired = await d.alertRule(run.id).catch(() => null);
    const dash = fired ? safeDashboard(await d.dashboard(fired.app, fired.rule).catch(() => null)) : null;
    const base = `Security: an alert run raised a private request on ${item.app} (${item.key}). Decide it in Needs you.`;
    return { kind: 'alert.raise', text: dash ? `${base} Dashboard: ${dash}` : base };
  }
  // A malicious-package report (call 7): one page, at once.
  if (row.event === 'event.item_opened' && data.kind === 'security-update' && data.malicious === true) {
    const item = await itemOf();
    if (!item || !(await d.pagedKeys.claim(item.key))) return null;
    return { kind: 'security.fix', text: maliciousPageText(item.app, item.key) };
  }
  // A fast-lane watch fix's pull request is ready for a person (call 4: critical, high).
  if (row.event === 'run.transition' && data.to === 'waiting' && data.waitKind === 'ci' && row.runId) {
    const run = await d.store.getRun(row.runId);
    if (run?.trigger !== 'security-update' || run.startClass !== 'security') return null;
    const item = await itemOf();
    if (!item || !(await d.pagedKeys.claim(item.key))) return null;
    return {
      kind: 'security.fix',
      text: `Security: a fix pull request for ${item.app} (${item.key}) is ready for review.`,
    };
  }
  return null;
}

export interface PageWatcher {
  /** Pages for the rows written since the last tick. */
  tick(): Promise<number>;
}

/**
 * Follows the run log and pages. It starts at the export's cursor (rows not yet exported may not
 * have paged either), so a restart pages a recent error at most twice, never not at all.
 */
export function createPageWatcher(d: PageWatcherDeps): PageWatcher {
  let cursor: number | null = null;
  const lastPaged = new Map<PageKind, number>();
  let running: Promise<number> | null = null;

  async function once(): Promise<number> {
    if (cursor === null) cursor = (await d.store.exportBacklog()).cursor;
    let sent = 0;
    for (;;) {
      const rows = await d.store.listLog({ afterId: cursor, limit: 500 });
      if (rows.length === 0) return sent;
      for (const row of rows) {
        cursor = row.id;
        if (d.defence) {
          const p = await defencePageOf(d.defence, row).catch(() => {
            d.log.error('ops.defence_page_failed', { event: row.event });
            return null;
          });
          if (p) {
            await d.pager.page(p.kind, { text: p.text });
            sent += 1;
            continue;
          }
        }
        const kind = pageKindOf(row);
        if (kind === null) continue;
        const now = d.now().getTime();
        const last = lastPaged.get(kind);
        if (last !== undefined && now - last < PAGE_REPEAT_MS) continue;
        lastPaged.set(kind, now);
        const detail: PageDetail =
          row.event === 'patch.stale' ? { component: row.data.component, ageDays: row.data.ageDays } : {};
        await d.pager.page(kind, detail);
        sent += 1;
      }
    }
  }

  return {
    tick() {
      running ??= once().finally(() => {
        running = null;
      });
      return running;
    },
  };
}
