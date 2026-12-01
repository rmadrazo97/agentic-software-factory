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
  type DeployPages,
  eventLevel,
  exportRuleFor,
  PAGE_DESTINATIONS,
  PAGE_KINDS,
  type PageDestination,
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
      const body = JSON.stringify({ text, kind, at: at.toISOString() });
      const results = await Promise.all(PAGE_DESTINATIONS.map((dest) => send(dest, body)));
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
