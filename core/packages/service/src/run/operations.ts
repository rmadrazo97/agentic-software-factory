// plan-ofs WP7a (§7.4): operations as code and the emergency stop, on an install whose applied tree
// is OFS. A legacy install never gets here (`ctx.factory.operations()` is null): its stops are the
// flag and the app-block rows alone, exactly as before.
//
// Stopping is instant and never depends on the forge: `pause`, `kill --all` and `kill --app` set the
// scope's emergency flag first, as today (`Control`). This module then, asynchronously and off the
// request path, carries the stop into code, and takes it out again on `resume`. Every pass derives
// its work from the state (the flag, the applied code, `factory_state.pause_pr`), so a forge failure
// or a restart is retried by the next pass (backoff per scope).
//
// Per scope (the factory, or one app), with `flag` = the emergency flag and `code` = the applied code
// pauses the scope:
// - flag set: an open resume PR covering the scope is closed first (a new stop closes it). The reconcile
//   rule: `code` and no resume PR left that could still merge → the flag is dropped
//   (`Store.reconcilePause`; logged `operations.reconciled`). Otherwise, `!code` and no stop PR yet → a stop
//   PR is opened. A merged stop PR whose code does not say paused (edited) leaves the flag: still stopped.
// - flag clear: an open stop PR is closed (resume). A requested resume opens a resume PR while the
//   code still pauses the scope; runs start again only when it is merged and applied.
//
// Fail closed: the flag is only ever dropped by the store's own check that the applied code holds
// the stop, and never while a resume PR for the scope could still merge (§16: the "stale resume PR"
// test needs this beyond the plan's literal rule).
import type { Actor, FactoryState, Repo } from '@asf/api';
import { ForgeError } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import type { Control } from './control.js';
import {
  type OperationsEdit,
  openOperationsPr,
  operationsBranchPattern,
  type StopScope,
  stopReasonText,
} from './stop-pr.js';

/** A pull request this module opened, as last read. */
export interface PausePr {
  number: number;
  branch: string;
  state: 'open' | 'merged' | 'closed';
}

/** One scope's record: its stop PR, and its resume PR (or a resume asked for and not opened yet). */
export interface ScopePrs {
  stop?: PausePr;
  resume?: PausePr | { pending: true };
}

/** `factory_state.pause_pr`. The factory scope's resume is the resume of everything (`resume`, no app). */
export interface PausePrs {
  factory?: ScopePrs;
  apps?: Record<string, ScopePrs>;
}

/** What `factory status` and the WP7b `operations` action will show, per scope. */
export interface ScopeView {
  scope: StopScope;
  emergency: boolean;
  codePaused: boolean;
  stopPr: PausePr | null;
  resumePr: PausePr | 'pending' | null;
  /** The flag is set and no stop PR could be opened yet (§7.4 "stop PR pending"). */
  stopPrPending: boolean;
  /** The flag is set and no stop PR is open (§7.4 "emergency stop not in code"). */
  notInCode: boolean;
}

export interface EmergencyStopsOptions {
  /** Least time between two passes from `tick` (default 60 s); a pass after a new apply runs at once. */
  intervalMs?: number;
  /** First retry delay after a forge failure, doubled up to `maxBackoffMs` (defaults 30 s, 30 min). */
  backoffMs?: number;
  maxBackoffMs?: number;
  scratchRoot?: string;
}

const ACTOR: Actor = 'service';
const APP_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;

function prOf(v: unknown): PausePr | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (!Number.isInteger(o.number) || typeof o.branch !== 'string') return null;
  if (o.state !== 'open' && o.state !== 'merged' && o.state !== 'closed') return null;
  return { number: o.number as number, branch: o.branch, state: o.state };
}

function scopePrsOf(v: unknown): ScopePrs | null {
  if (v === undefined) return {};
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: ScopePrs = {};
  if (o.stop !== undefined) {
    const p = prOf(o.stop);
    if (!p) return null;
    out.stop = p;
  }
  if (o.resume !== undefined) {
    const r = o.resume as Record<string, unknown> | null;
    if (r && r.pending === true && Object.keys(r).length === 1) out.resume = { pending: true };
    else {
      const p = prOf(o.resume);
      if (!p) return null;
      out.resume = p;
    }
  }
  return out;
}

/** `pause_pr` as stored; null for a value this release did not write (then nothing is reconciled). */
export function parsePausePrs(raw: unknown): PausePrs | null {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const out: PausePrs = {};
  const f = scopePrsOf(o.factory);
  if (f === null) return null;
  if (o.factory !== undefined) out.factory = f;
  if (o.apps !== undefined) {
    if (typeof o.apps !== 'object' || o.apps === null || Array.isArray(o.apps)) return null;
    out.apps = {};
    for (const [app, v] of Object.entries(o.apps)) {
      const s = scopePrsOf(v);
      if (s === null || !APP_RE.test(app)) return null;
      out.apps[app] = s;
    }
  }
  return out;
}

function keyOf(scope: StopScope): string {
  return scope.kind === 'factory' ? 'factory' : `app:${scope.app}`;
}

function getScope(prs: PausePrs, scope: StopScope): ScopePrs {
  return (scope.kind === 'factory' ? prs.factory : prs.apps?.[scope.app]) ?? {};
}

/** `prs` with `scope`'s record replaced (an empty record is removed). */
function withScope(prs: PausePrs, scope: StopScope, rec: ScopePrs): PausePrs {
  const empty = rec.stop === undefined && rec.resume === undefined;
  if (scope.kind === 'factory') {
    const { factory: _old, ...rest } = prs;
    return empty ? rest : { ...rest, factory: rec };
  }
  const apps = { ...(prs.apps ?? {}) };
  if (empty) delete apps[scope.app];
  else apps[scope.app] = rec;
  const { apps: _old, ...rest } = prs;
  return Object.keys(apps).length === 0 ? rest : { ...rest, apps };
}

/** What `pause_pr` stores: null when no scope has a record left. */
function stored(prs: PausePrs): Record<string, unknown> | null {
  return Object.keys(prs).length === 0 ? null : (prs as Record<string, unknown>);
}

/** The applied code pauses `scope`. For the factory's resume (everything): `paused` or any app. */
function codeSays(st: FactoryState, scope: StopScope): boolean {
  const ops = st.operations;
  if (!ops) return false;
  return scope.kind === 'factory' ? ops.codePaused : ops.codePausedApps.includes(scope.app);
}

function codeSaysAny(st: FactoryState): boolean {
  return !!st.operations && (st.operations.codePaused || st.operations.codePausedApps.length > 0);
}

/**
 * One scope's view from its flag, what the applied code says and its record: the pass's `record` and
 * the WP7b `operations` action (read at call time) share it.
 */
export function scopeViewOf(scope: StopScope, flag: boolean, code: boolean, rec: ScopePrs): ScopeView {
  const resume = rec.resume ? ('pending' in rec.resume ? ('pending' as const) : rec.resume) : null;
  const stopOpen = rec.stop?.state === 'open';
  return {
    scope,
    emergency: flag,
    codePaused: code,
    stopPr: rec.stop ?? null,
    resumePr: resume,
    stopPrPending: flag && !code && !rec.stop,
    notInCode: flag && !code && !stopOpen,
  };
}

/** A scope's record in `pause_pr` (empty when it has none). */
export function scopePrsIn(prs: PausePrs, scope: StopScope): ScopePrs {
  return getScope(prs, scope);
}

export class EmergencyStops {
  private inFlight: Promise<void> | null = null;
  private again = false;
  private lastPass = Number.NEGATIVE_INFINITY;
  private lastCommit: string | null = null;
  private readonly backoff = new Map<string, { next: number; delay: number }>();
  /** The control repo's open PRs, read at most once per pass (`sweepResumes`). */
  private openList: Promise<{ number: number; headRef: string }[]> | null = null;
  /** The PRs this pass closed (the shared list above still shows them open). */
  private readonly closedInPass = new Set<number>();
  /** App blocks with no PR (a name outside the DNS label pattern), logged once each. */
  private readonly skipped = new Set<string>();
  private readonly views = new Map<string, ScopeView>();
  private readonly intervalMs: number;
  private readonly backoffMs: number;
  private readonly maxBackoffMs: number;

  constructor(
    private readonly ctx: () => ServiceContext,
    private readonly control: Control,
    private readonly opts: EmergencyStopsOptions = {},
  ) {
    this.intervalMs = opts.intervalMs ?? 60_000;
    this.backoffMs = opts.backoffMs ?? 30_000;
    this.maxBackoffMs = opts.maxBackoffMs ?? 30 * 60_000;
  }

  /** Whether this install's applied tree is OFS (null operations: legacy, nothing to do). */
  private active(): boolean {
    const c = this.ctx();
    return (c.factory.operations?.() ?? null) !== null;
  }

  /** The scopes as the last pass saw them (for status and the WP7b `operations` action). */
  view(): ScopeView[] {
    return [...this.views.values()];
  }

  /** Starts a pass now, off the caller's path (a pause, kill or resume). Never throws. */
  kick(): void {
    if (!this.active()) return;
    void this.sync().catch(() => undefined);
  }

  /** The run module's tick: a pass when the interval passed or a new version applied. Never blocks. */
  tick(): void {
    if (!this.active()) return;
    const c = this.ctx();
    const commit = c.factory.current()?.commit ?? null;
    const now = c.clock.now().getTime();
    if (commit === this.lastCommit && now - this.lastPass < this.intervalMs) return;
    this.kick();
  }

  /**
   * One pass (one at a time; a call during a pass runs one more after it). Errors are logged and
   * retried by a later pass; a pass never throws to its caller.
   */
  sync(): Promise<void> {
    if (this.inFlight) {
      this.again = true;
      return this.inFlight;
    }
    this.inFlight = (async () => {
      do {
        this.again = false;
        try {
          await this.pass();
        } catch (e) {
          this.ctx().log.warn('operations.sync_failed', { error: e instanceof Error ? e.name : 'unknown' });
        }
      } while (this.again);
    })().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /**
   * `resume` (all, or one app) asked to clear a stop the applied code holds: records the resume, so a
   * pass opens its PR. Nothing when the code does not pause the scope. Best effort: a failure is
   * logged (the scope stays stopped until `resume` is asked again).
   */
  async requestResume(scope: StopScope): Promise<void> {
    if (!this.active()) return;
    const c = this.ctx();
    try {
      if (!c.store.updatePausePrs) return;
      const st = await c.store.getFactoryState();
      if (!(scope.kind === 'factory' ? codeSaysAny(st) : codeSays(st, scope))) return;
      await c.store.updatePausePrs((cur) => {
        const prs = parsePausePrs(cur);
        if (prs === null) throw new Error('pause_pr holds a value this release did not write');
        const rec = getScope(prs, scope);
        // A resume PR already recorded (open, or merged and not applied yet) is kept: replacing it
        // with a request would let a later stop forget a resume that can still apply.
        if (rec.resume && !('pending' in rec.resume) && rec.resume.state !== 'closed') return stored(prs);
        return stored(withScope(prs, scope, { ...rec, resume: { pending: true } }));
      });
    } catch (e) {
      c.log.warn('operations.resume_unrecorded', { error: e instanceof Error ? e.name : 'unknown' });
    }
    this.kick();
  }

  private async pass(): Promise<void> {
    if (!this.active()) return;
    const c = this.ctx();
    const store = c.store;
    if (!store.reconcilePause || !store.getPausePrs || !store.updatePausePrs) return;
    this.lastPass = c.clock.now().getTime();
    this.lastCommit = c.factory.current()?.commit ?? null;
    const st = await store.getFactoryState();
    if (!st.operations) return;
    await this.control.loadBlocks();
    const prs = parsePausePrs(await store.getPausePrs());
    if (prs === null) {
      // Never guess: a record this release cannot read might hold a resume PR still open.
      c.log.error('operations.pause_pr_unreadable', {});
      return;
    }
    const apps = new Set([...this.control.killedApps.list(), ...Object.keys(prs.apps ?? {})]);
    const scopes: StopScope[] = [
      { kind: 'factory' },
      ...[...apps].sort().map((app) => ({ kind: 'app' as const, app })),
    ];
    this.views.clear();
    this.openList = null;
    this.closedInPass.clear();
    for (const scope of scopes) {
      try {
        await this.scope(scope, st);
      } catch (e) {
        c.log.warn('operations.scope_failed', {
          scope: scope.kind,
          error: e instanceof Error ? e.name : 'unknown',
        });
      }
    }
  }

  /** Writes one scope's record from the latest stored value (other scopes' changes kept). */
  private async save(scope: StopScope, update: (rec: ScopePrs) => ScopePrs): Promise<ScopePrs> {
    const store = this.ctx().store;
    let saved: ScopePrs = {};
    await store.updatePausePrs?.((cur) => {
      const prs = parsePausePrs(cur);
      if (prs === null) throw new Error('pause_pr holds a value this release did not write');
      saved = update(getScope(prs, scope));
      return stored(withScope(prs, scope, saved));
    });
    return saved;
  }

  /** The stored `pause_pr`, read now (not the pass's first read: a resume may have been recorded since). */
  private async fresh(): Promise<PausePrs> {
    const prs = parsePausePrs(await this.ctx().store.getPausePrs?.());
    if (prs === null) throw new Error('pause_pr holds a value this release did not write');
    return prs;
  }

  private async scope(scope: StopScope, st: FactoryState): Promise<void> {
    const c = this.ctx();
    const flag = scope.kind === 'factory' ? st.operations?.emergency === true : this.control.killedApps.has(scope.app);
    const code = codeSays(st, scope);
    if (scope.kind === 'app' && !APP_RE.test(scope.app)) {
      // Review of #208 (Q5): a block for a name no `pausedApps` entry can hold (outside the DNS
      // label pattern) has no PR; the flag alone holds it, and nothing is recorded or retried.
      if (!this.skipped.has(scope.app)) {
        this.skipped.add(scope.app);
        c.log.warn('operations.pr_skipped', { scope: scope.kind, why: 'app-name' });
      }
      this.record(scope, st, {}, flag);
      return;
    }
    let rec = getScope(await this.fresh(), scope);

    if (flag) {
      // A new stop closes any resume PR for the scope. The factory's resume clears every app too, so
      // it covers each app's scope as well.
      let resumeLeft = false;
      rec = await this.settleResume(scope, rec, code);
      if (rec.resume) resumeLeft = true;
      if (scope.kind === 'app') {
        // Read again: the factory scope may have opened its resume PR earlier in this pass.
        const fresh = await this.fresh();
        const all = await this.settleResume({ kind: 'factory' }, getScope(fresh, { kind: 'factory' }), codeSaysAny(st));
        if (all.resume) resumeLeft = true;
      }
      // Review of #208: also every open resume PR on the forge for the scope (or the factory's resume
      // of everything), recorded or not: a lost record must not leave one that can still merge.
      if (!(await this.sweepResumes(scope))) resumeLeft = true;
      if (code && !resumeLeft) {
        // The reconcile rule: the code holds the stop now, so the flag is redundant.
        const arg =
          scope.kind === 'factory' ? { scope: 'factory' as const } : { scope: 'app' as const, app: scope.app };
        const reconciled = (await c.store.reconcilePause?.(arg, ACTOR)) === true;
        if (reconciled) {
          if (scope.kind === 'app') this.control.killedApps.unblock(scope.app);
          c.log.info('operations.reconciled', { scope: scope.kind });
        }
        let stopGone = true;
        if (rec.stop?.state === 'open' && (await this.prState(rec.stop)) === 'open') {
          stopGone = await this.close(
            rec.stop,
            'The applied code now holds this stop; this pull request is no longer needed.',
          );
        }
        // A stop PR whose close failed stays on record (a later pass closes it).
        if (stopGone) rec = await this.save(scope, (r) => ({ ...(r.resume ? { resume: r.resume } : {}) }));
        // Refused (a resume was recorded meanwhile): the flag still holds; the next pass settles it.
        this.record(scope, st, rec, !reconciled);
        return;
      }
      if (!code) {
        if (!rec.stop) {
          const opened = await this.open(scope, {
            kind: 'stop',
            scope,
            reason: stopReasonText(scope.kind === 'factory' ? (st.pauseReason ?? 'owner') : 'kill-app'),
          });
          if (opened) rec = await this.save(scope, (r) => ({ ...r, stop: opened }));
        } else if (rec.stop.state === 'open') {
          const now = await this.prState(rec.stop);
          if (now !== rec.stop.state)
            rec = await this.save(scope, (r) => (r.stop ? { ...r, stop: { ...r.stop, state: now } } : r));
        }
      }
      this.record(scope, st, rec, true);
      return;
    }

    // No flag: a stop PR left open is closed (the scope was resumed). Kept on record while the close
    // fails (review of #208), so a later pass closes it.
    if (rec.stop) {
      const gone =
        rec.stop.state !== 'open' ||
        (await this.close(rec.stop, 'The emergency stop was lifted (`factory resume`).')) ||
        (await this.prState(rec.stop)) !== 'open';
      if (gone) rec = await this.save(scope, (r) => ({ ...(r.resume ? { resume: r.resume } : {}) }));
    }
    const resume = rec.resume;
    const holds = scope.kind === 'factory' ? codeSaysAny(st) : code;
    if (resume && 'pending' in resume) {
      if (!holds) rec = await this.save(scope, (r) => ({ ...(r.stop ? { stop: r.stop } : {}) }));
      else {
        const opened = await this.open(scope, { kind: 'resume', scope });
        if (opened) rec = await this.save(scope, (r) => ({ ...r, resume: opened }));
      }
    } else if (resume) {
      const now = resume.state === 'open' ? await this.prState(resume) : resume.state;
      // Applied (the code no longer holds the stop), or declined (closed unmerged): the record goes.
      if (!holds || now === 'closed') {
        const gone = now !== 'open' || (await this.close(resume, 'The applied code no longer holds this stop.'));
        if (gone) rec = await this.save(scope, (r) => ({ ...(r.stop ? { stop: r.stop } : {}) }));
      } else if (now !== resume.state) {
        rec = await this.save(scope, (r) => ({ ...r, resume: { ...resume, state: now } }));
      }
    }
    this.record(scope, st, rec, false);
  }

  /**
   * Under a new stop: closes the scope's resume PR. Returns the record left: no resume when it was
   * only asked for, was closed unmerged, or merged and already applied (the code no longer holds the
   * stop); a resume when it is still open (the close failed) or merged and not applied yet.
   */
  private async settleResume(scope: StopScope, rec: ScopePrs, code: boolean): Promise<ScopePrs> {
    const resume = rec.resume;
    if (!resume) return rec;
    if ('pending' in resume) return this.save(scope, (r) => ({ ...(r.stop ? { stop: r.stop } : {}) }));
    let state = resume.state;
    if (state === 'open') {
      state = await this.prState(resume);
      if (
        state === 'open' &&
        (await this.close(resume, 'A new emergency stop is in force; this resume is withdrawn.'))
      ) {
        state = await this.prState(resume);
      }
    }
    if (state === 'closed' || (state === 'merged' && !code)) {
      return this.save(scope, (r) => ({ ...(r.stop ? { stop: r.stop } : {}) }));
    }
    if (state !== resume.state) return this.save(scope, (r) => ({ ...r, resume: { ...resume, state } }));
    return rec;
  }

  /**
   * Under a new stop: closes every open resume PR on the forge whose head is a resume branch for the
   * scope, or the factory's resume of everything (`operationsBranchPattern`). True when none is left
   * open; false when the list cannot be read or a close failed (then the flag stays: fail closed).
   */
  private async sweepResumes(scope: StopScope): Promise<boolean> {
    const c = this.ctx();
    const mine = operationsBranchPattern('resume', scope);
    const all = operationsBranchPattern('resume', { kind: 'factory' });
    let open: { number: number; headRef: string }[];
    try {
      // One list per pass, shared by its scopes.
      this.openList ??= c.forge.listOpenPRs(c.config.controlRepo as Repo);
      open = (await this.openList).filter((p) => mine.test(p.headRef) || all.test(p.headRef));
    } catch (e) {
      this.openList = null;
      c.log.warn('operations.pr_list_failed', { error: e instanceof ForgeError ? e.code : 'unknown' });
      return false;
    }
    let ok = true;
    for (const p of open) {
      if (this.closedInPass.has(p.number)) continue;
      const closed = await this.close(
        { number: p.number, branch: p.headRef, state: 'open' },
        'A new emergency stop is in force; this resume is withdrawn.',
      );
      if (!closed) ok = false;
    }
    return ok;
  }

  /** Opens the PR for `edit`, with backoff per scope and kind. Null: not opened (yet). */
  private async open(scope: StopScope, edit: OperationsEdit): Promise<PausePr | null> {
    const c = this.ctx();
    const key = `${edit.kind}:${keyOf(scope)}`;
    const now = c.clock.now().getTime();
    const b = this.backoff.get(key);
    if (b && now < b.next) return null;
    try {
      const r = await openOperationsPr(
        {
          forge: c.forge,
          controlRepo: c.config.controlRepo as Repo,
          ...(this.opts.scratchRoot ? { scratchRoot: this.opts.scratchRoot } : {}),
        },
        edit,
      );
      if (r.kind === 'opened') {
        this.backoff.delete(key);
        c.log.info('operations.pr_opened', { kind: edit.kind, scope: scope.kind, pr: r.number });
        return { number: r.number, branch: r.branch, state: 'open' };
      }
      // `unchanged`: the head already says it (it applies soon); `refused`: logged, retried later.
      if (r.kind === 'refused') c.log.warn('operations.pr_refused', { kind: edit.kind, scope: scope.kind, why: r.why });
      this.delay(key, now);
      return null;
    } catch (e) {
      c.log.warn('operations.pr_failed', {
        kind: edit.kind,
        scope: scope.kind,
        error: e instanceof ForgeError ? e.code : e instanceof Error ? e.name : 'unknown',
      });
      this.delay(key, now);
      return null;
    }
  }

  private delay(key: string, now: number): void {
    const prev = this.backoff.get(key);
    const delay = prev ? Math.min(prev.delay * 2, this.maxBackoffMs) : this.backoffMs;
    this.backoff.set(key, { next: now + delay, delay });
  }

  /** The PR's state on the forge; unreadable: as recorded (never read as closed). */
  private async prState(pr: PausePr): Promise<PausePr['state']> {
    const c = this.ctx();
    try {
      return (await c.forge.getPR(c.config.controlRepo as Repo, pr.number)).state;
    } catch {
      return pr.state;
    }
  }

  /**
   * Closes an open PR of ours (its head must be `pr.branch`, opened by the App: the forge checks),
   * then comments why: never a comment on a PR the check refused. True: closed. False: refused or
   * failed, logged, and not tried again before a backoff (the caller keeps its record; fail closed).
   */
  private async close(pr: PausePr, why: string): Promise<boolean> {
    const c = this.ctx();
    const repo = c.config.controlRepo as Repo;
    const key = `close:${pr.number}`;
    const now = c.clock.now().getTime();
    const b = this.backoff.get(key);
    if (b && now < b.next) return false;
    try {
      if (!c.forge.closePR) throw new Error('the forge cannot close a pull request');
      await c.forge.closePR(repo, pr.number, pr.branch);
    } catch (e) {
      c.log.warn('operations.pr_close_failed', {
        pr: pr.number,
        error: e instanceof ForgeError ? e.code : e instanceof Error ? e.name : 'unknown',
      });
      this.delay(key, now);
      return false;
    }
    this.backoff.delete(key);
    this.closedInPass.add(pr.number);
    try {
      await c.forge.comment(repo, pr.number, `${why}\n\nClosed by the factory service.`);
    } catch {
      // The PR is closed; the comment is only its explanation.
    }
    return true;
  }

  private record(scope: StopScope, st: FactoryState, rec: ScopePrs, flag: boolean): void {
    const view = scopeViewOf(scope, flag, codeSays(st, scope), rec);
    this.views.set(keyOf(scope), view);
    if (view.notInCode) this.ctx().log.warn('operations.stop_not_in_code', { scope: scope.kind });
  }
}
