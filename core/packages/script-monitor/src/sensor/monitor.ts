// One sensor run (security README, "Proactive defence", "Sensor"). No model is involved: fetch
// each inventoried script and page, hash, compare with the baseline on the protected branch, and on
// a change open the sensor's own pull request with the new copy (it is the only writer of the
// baseline, SEC-4), then post fixed fields to the factory's `alert` trigger. Issues for a person:
// a header appears or disappears, a fetch fails, the factory does not answer, a sensor pull
// request waits over 7 days, a critical script changes, alerts are capped.
//
// Once per script and hash: a change whose branch already exists (open, merged or closed) is not
// raised again. Every name written comes from the inventory's IDs (`layout.ts`).
import { postAlert, type ScriptAlert } from './alert.js';
import {
  type PageBaseline,
  pageBaselineBytes,
  parsePageBaseline,
  parseScriptBaseline,
  type ScriptBaseline,
  scriptBaselineBytes,
} from './baseline.js';
import { type FetchLike, fetchBounded, sha256Hex } from './fetch.js';
import type { Forge, SensorPull } from './forge.js';
import { namesNewHost } from './hosts.js';
import { type Inventory, inventoryHosts, type PageEntry, type ScriptEntry } from './inventory.js';
import {
  BRANCH_PREFIX,
  DEFAULTS,
  pageBaselinePath,
  pageBranch,
  scriptBaselinePath,
  scriptBranch,
  scriptCopyPath,
  WATCHED_HEADERS,
  type WatchedHeader,
} from './layout.js';

export interface MonitorDeps {
  /** Scripts, pages and the alert post. `globalThis.fetch` in CI; fakes in tests. */
  readonly fetch: FetchLike;
  readonly forge: Forge;
  /** A file of the protected branch's checkout by repo path; null when absent. */
  readonly readRepoFile: (path: string) => Promise<Uint8Array | null>;
  readonly now: () => Date;
  /** The CI run ID (digits). */
  readonly runId: string;
  /** The `alert` webhook secret; null when the inventory names no factory. */
  readonly alertSecret: Uint8Array | null;
}

/** Fixed words for the job summary and the tests; never response text. */
export const ITEM_STATES = [
  'unchanged',
  'presence-only',
  'first-copy',
  'changed',
  'already-seen',
  'fetch-failed',
  'baseline-unreadable',
  'forge-error',
] as const;
export type ItemState = (typeof ITEM_STATES)[number];

export const ALERT_OUTCOMES = ['sent', 'log-only', 'capped', 'factory-capped', 'no-factory', 'not-answered'] as const;
export type AlertOutcome = (typeof ALERT_OUTCOMES)[number];

export interface ItemReport {
  readonly kind: 'script' | 'page';
  readonly id: string;
  readonly state: ItemState;
  readonly oldHash: string | null;
  readonly newHash: string | null;
  readonly pr: number | null;
  readonly alert: AlertOutcome | null;
}

export interface MonitorReport {
  readonly items: readonly ItemReport[];
  /** Titles of the issues opened by this run. */
  readonly issuesOpened: readonly string[];
  /** The alerts actually posted (for the summary and the tests). */
  readonly alertsSent: readonly ScriptAlert[];
  /** Forge errors: the job ends red when any happened. */
  readonly errors: readonly string[];
}

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

function issueBody(lines: readonly string[]): string {
  return `${lines.join('\n')}\n\nOpened by the script monitor. No model was involved.\n`;
}

export async function runMonitor(inv: Inventory, deps: MonitorDeps): Promise<MonitorReport> {
  const items: ItemReport[] = [];
  const issuesOpened: string[] = [];
  const alertsSent: ScriptAlert[] = [];
  const errors: string[] = [];
  const known = inventoryHosts(inv);

  let pulls: SensorPull[];
  let openIssues: Set<string>;
  try {
    pulls = await deps.forge.sensorPulls();
    openIssues = new Set(await deps.forge.openIssueTitles());
  } catch (e) {
    return { items, issuesOpened, alertsSent, errors: [`forge: ${(e as Error).message}`] };
  }

  async function issue(title: string, lines: readonly string[], owner: string): Promise<void> {
    if (openIssues.has(title)) return;
    try {
      await deps.forge.openIssue({ title, body: issueBody(lines), owner });
      openIssues.add(title);
      issuesOpened.push(title);
    } catch (e) {
      errors.push(`issue: ${(e as Error).message}`);
    }
  }

  async function change(
    branch: string,
    files: { path: string; bytes: Uint8Array }[],
    title: string,
    body: string,
    owner: string,
  ): Promise<number | null> {
    try {
      const n = await deps.forge.openChange({ branch, files, message: title, title, body, reviewer: owner });
      pulls.unshift({ number: n, open: true, branch, createdAt: deps.now() });
      return n;
    } catch (e) {
      errors.push(`pull request: ${(e as Error).message}`);
      return null;
    }
  }

  const seen = (branch: string): boolean => pulls.some((p) => p.branch === branch);
  const limits = { maxBytes: inv.maxBytes, timeoutMs: inv.timeoutMs, userAgent: inv.userAgent };

  for (const s of inv.scripts) items.push(await checkScript(s));
  for (const p of inv.pages) items.push(await checkPage(p));

  // Sensor pull requests a person has not decided on within 7 days (one issue each).
  const now = deps.now().getTime();
  for (const p of pulls) {
    if (p.open && now - p.createdAt.getTime() > DEFAULTS.stalePrDays * DAY_MS) {
      const owner = ownerOfBranch(inv, p.branch);
      await issue(
        `Script monitor pull request waiting over ${DEFAULTS.stalePrDays} days: #${p.number}`,
        [
          `Pull request #${p.number} from the script monitor has had no decision for over ${DEFAULTS.stalePrDays} days.`,
          'Until it is merged or closed, the baseline does not match what the page loads.',
        ],
        owner,
      );
    }
  }
  return { items, issuesOpened, alertsSent, errors };

  async function readBaseline<T>(path: string, parse: (b: Uint8Array) => T | null): Promise<T | null | 'bad'> {
    const bytes = await deps.readRepoFile(path);
    if (bytes === null) return null;
    return parse(bytes) ?? 'bad';
  }

  async function checkScript(s: ScriptEntry): Promise<ItemReport> {
    const r = (state: ItemState, o: Partial<ItemReport> = {}): ItemReport => ({
      kind: 'script',
      id: s.id,
      state,
      oldHash: null,
      newHash: null,
      pr: null,
      alert: null,
      ...o,
    });
    const base = await readBaseline<ScriptBaseline>(scriptBaselinePath(s.id), (b) => parseScriptBaseline(b, s.id));
    if (base === 'bad') {
      await issue(
        `Script monitor baseline unreadable: ${s.id}`,
        [`The baseline record for \`${s.id}\` does not parse. The script is not compared until it is fixed.`],
        s.owner,
      );
      return r('baseline-unreadable');
    }
    const got = await fetchBounded(deps.fetch, s.url, limits);
    if (!got.ok) {
      const gone = got.status === 404 || got.status === 410;
      await issue(
        gone ? `Script disappeared: ${s.id}` : `Script fetch failed: ${s.id}`,
        [
          `Script \`${s.id}\` (${s.url}) could not be fetched: ${got.failure}${got.status ? `, status ${got.status}` : ''}.`,
        ],
        s.owner,
      );
      return r('fetch-failed', { oldHash: base?.sha256 ?? null });
    }

    if (s.hash === 'off') {
      if (base !== null && base.hash === 'off') return r('presence-only');
      const record: ScriptBaseline = { version: 1, id: s.id, hash: 'off', sha256: null, bytes: null };
      const bytes = scriptBaselineBytes(record);
      const branch = scriptBranch(s.id, sha256Hex(bytes));
      if (seen(branch)) return r('already-seen');
      const pr = await change(
        branch,
        [{ path: scriptBaselinePath(s.id), bytes }],
        `Unverified script change: ${s.id} (presence only)`,
        prBody(
          s,
          base?.sha256 ?? null,
          null,
          'The inventory marks this script `hash: off`: only its presence is watched from now on.',
        ),
        s.owner,
      );
      return r(pr === null ? 'forge-error' : 'first-copy', { pr });
    }

    const record: ScriptBaseline = {
      version: 1,
      id: s.id,
      hash: 'on',
      sha256: got.sha256,
      bytes: got.bytes.byteLength,
    };
    const files = [
      { path: scriptBaselinePath(s.id), bytes: scriptBaselineBytes(record) },
      { path: scriptCopyPath(s.id), bytes: got.bytes },
    ];
    const branch = scriptBranch(s.id, got.sha256);
    if (base === null || base.hash === 'off' || base.sha256 === null || base.bytes === null) {
      if (seen(branch)) return r('already-seen', { newHash: got.sha256 });
      const pr = await change(
        branch,
        files,
        `Unverified script change: ${s.id} (first copy)`,
        prBody(s, null, got.sha256, 'This is the first copy the monitor records for this script.'),
        s.owner,
      );
      return r(pr === null ? 'forge-error' : 'first-copy', { newHash: got.sha256, pr });
    }
    if (base.sha256 === got.sha256) return r('unchanged', { oldHash: base.sha256, newHash: got.sha256 });
    const hashes = { oldHash: base.sha256, newHash: got.sha256 };
    if (seen(branch)) return r('already-seen', hashes);

    const pr = await change(
      branch,
      files,
      `Unverified script change: ${s.id}`,
      prBody(s, base.sha256, got.sha256, null),
      s.owner,
    );
    if (pr === null) return r('forge-error', hashes);
    if (s.critical) {
      await issue(
        `Critical script changed: ${s.id} (${got.sha256.slice(0, 12)})`,
        [
          `Script \`${s.id}\` is marked critical and changed. Pull request #${pr} holds the new copy.`,
          'Review the diff before anything else. No removal is proposed for a critical script: a person decides any change.',
        ],
        s.owner,
      );
    }
    const alert: ScriptAlert = {
      script: s.id,
      old_hash: base.sha256,
      new_hash: got.sha256,
      sensor_run: deps.runId,
      pr,
      old_bytes: base.bytes,
      new_bytes: got.bytes.byteLength,
      new_host: namesNewHost(got.bytes, known),
      critical: s.critical,
    };
    return r('changed', { ...hashes, pr, alert: await sendAlert(s, alert) });
  }

  async function sendAlert(s: ScriptEntry, alert: ScriptAlert): Promise<AlertOutcome> {
    if (inv.factory === null || deps.alertSecret === null) return 'no-factory';
    const now = deps.now();
    if (inv.logOnlyUntil !== null && now.getTime() < inv.logOnlyUntil.getTime()) return 'log-only';
    const prefix = `${BRANCH_PREFIX}script/${s.id}/`;
    const lastHour = pulls.filter(
      (p) => p.branch.startsWith(prefix) && now.getTime() - p.createdAt.getTime() < HOUR_MS,
    );
    if (lastHour.length > inv.perScriptHourlyCap) {
      await issue(
        `Script alerts capped: ${s.id}`,
        [
          `Script \`${s.id}\` changed more than ${inv.perScriptHourlyCap} times within an hour.`,
          'Further changes this hour open their pull requests but send no alert to the factory.',
          `If it changes on every fetch, a person may mark it \`hash: off\` in the inventory (owner ${s.owner}).`,
        ],
        s.owner,
      );
      return 'capped';
    }
    const res = await postAlert(deps.fetch, inv.factory, deps.alertSecret, alert, now, inv.timeoutMs);
    if (res === 'accepted') {
      alertsSent.push(alert);
      return 'sent';
    }
    if (res === 'capped') return 'factory-capped';
    await issue(
      'Script monitor: the factory did not answer',
      [
        `An alert for script \`${s.id}\` was not accepted (${res}). Its pull request is open; review it as usual.`,
        'Check the factory hook source and the alert secret.',
      ],
      s.owner,
    );
    return 'not-answered';
  }

  async function checkPage(p: PageEntry): Promise<ItemReport> {
    const r = (state: ItemState, o: Partial<ItemReport> = {}): ItemReport => ({
      kind: 'page',
      id: p.id,
      state,
      oldHash: null,
      newHash: null,
      pr: null,
      alert: null,
      ...o,
    });
    const base = await readBaseline<PageBaseline>(pageBaselinePath(p.id), (b) => parsePageBaseline(b, p.id));
    if (base === 'bad') {
      await issue(
        `Script monitor baseline unreadable: ${p.id}`,
        [`The header baseline for page \`${p.id}\` does not parse. It is not compared until it is fixed.`],
        p.owner,
      );
      return r('baseline-unreadable');
    }
    const got = await fetchBounded(deps.fetch, p.url, { ...limits, headersOnly: true });
    if (!got.ok) {
      const gone = got.status === 404 || got.status === 410;
      await issue(
        gone ? `Page disappeared: ${p.id}` : `Page fetch failed: ${p.id}`,
        [
          `Page \`${p.id}\` (${p.url}) could not be fetched: ${got.failure}${got.status ? `, status ${got.status}` : ''}.`,
        ],
        p.owner,
      );
      return r('fetch-failed');
    }
    const record: PageBaseline = { version: 1, id: p.id, headers: got.headers };
    const bytes = pageBaselineBytes(record);
    const newHash = sha256Hex(bytes);
    const oldHash = base === null ? null : sha256Hex(pageBaselineBytes(base));
    if (oldHash === newHash) return r('unchanged', { oldHash, newHash });
    const branch = pageBranch(p.id, newHash);
    if (seen(branch)) return r('already-seen', { oldHash, newHash });
    const moved: { name: WatchedHeader; how: 'appeared' | 'disappeared' }[] = [];
    if (base !== null) {
      for (const name of WATCHED_HEADERS) {
        if (base.headers[name] === null && got.headers[name] !== null) moved.push({ name, how: 'appeared' });
        if (base.headers[name] !== null && got.headers[name] === null) moved.push({ name, how: 'disappeared' });
      }
    }
    const pr = await change(
      branch,
      [{ path: pageBaselinePath(p.id), bytes }],
      base === null
        ? `Unverified security header change: ${p.id} (first copy)`
        : `Unverified security header change: ${p.id}`,
      [
        `Page \`${p.id}\`: ${p.url}`,
        `Owner: ${p.owner}`,
        '',
        'The security headers this page sent differ from the baseline. This pull request records them.',
        'It carries no verdict. Merge it only once you know why they changed.',
        '',
        'Opened by the script monitor. No model was involved.',
      ].join('\n'),
      p.owner,
    );
    for (const m of moved) {
      await issue(
        `Security header ${m.how}: ${p.id} ${m.name}`,
        [
          `Page \`${p.id}\` (${p.url}): \`${m.name}\` ${m.how}.${pr === null ? '' : ` Pull request #${pr} records it.`}`,
        ],
        p.owner,
      );
    }
    return r(pr === null ? 'forge-error' : base === null ? 'first-copy' : 'changed', { oldHash, newHash, pr });
  }
}

/** The pull request text: inventory fields and hashes only. It carries no verdict and no model text. */
function prBody(s: ScriptEntry, oldHash: string | null, newHash: string | null, note: string | null): string {
  return [
    `Script \`${s.id}\`: ${s.url}`,
    `Owner: ${s.owner}${s.critical ? ' (critical)' : ''}`,
    `Why the page loads it: ${s.reason}`,
    `What breaks without it: ${s.breaks}`,
    `Old hash: ${oldHash ?? 'none'}`,
    `New hash: ${newHash ?? 'not hashed'}`,
    '',
    ...(note === null ? [] : [note, '']),
    'The monitor fetched a copy that differs from the baseline. This pull request records it.',
    'It carries no verdict. Review the diff of the copy before merging: merging accepts the new copy as the baseline.',
    '',
    'Opened by the script monitor. No model was involved.',
  ].join('\n');
}

function ownerOfBranch(inv: Inventory, branch: string): string {
  const parts = branch.split('/');
  const id = parts[2];
  const e = parts[1] === 'page' ? inv.pages.find((p) => p.id === id) : inv.scripts.find((s) => s.id === id);
  return e?.owner ?? inv.scripts[0]?.owner ?? inv.pages[0]?.owner ?? '@ghost';
}
