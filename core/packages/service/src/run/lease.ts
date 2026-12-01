// The lease writer (plan-v0.7 3.1 "Lease", identity 7 and 9; inv-62, inv-63, inv-67). At a key
// route step's start the service reads the key from `DeployConfig.modelKey.file` (one file on the
// KVM host, mode 0600, never a symlink), checks its form with the route (`checkKey`: an API-key
// form only, a subscription or OAuth token is refused), records the issue (`credential.issued`,
// name and host only) and hands the value to `Proxy.start` as the secret the step's model rule
// names; the proxy alone holds it from then on (its SDS file). The lease ends at step end
// (`credential.ended`) or at `CREDENTIAL_LEASE_MS`, when it is renewed, up to the run's time left;
// a renewal that fails ends the step (fail closed). The value is never logged, never in an error,
// a refusal or a row: refusals are fixed rule codes.
import { lstat, readFile } from 'node:fs/promises';
import { CREDENTIAL_LEASE_MS, type DeployConfig } from '@asf/api';
import type { KeyRoute, ModelRule } from '@asf/seams';
import type { ServiceContext } from '../context.js';

/** Refusal codes of the lease writer (the step's `start.refused` rules). */
export const LEASE_RULES = {
  /** `DeployConfig.modelKey` is absent: no key route is wired. */
  noModelKey: 'no-model-key',
  /** The route's rule names another SDS secret than the deployment's key. */
  secretRefMismatch: 'secret-ref-mismatch',
  /** The key file is missing, not a regular file, a symlink, empty or too large. */
  keyUnreadable: 'key-unreadable',
  /** The key file is readable by its group or others (it must be 0600 or stricter). */
  keyFileMode: 'key-file-mode',
  /** The route refused the value's form (`checkKey`; inv-63). */
  keyForm: 'key-form',
  /** The issue could not be recorded: no record, no key (identity 9). */
  leaseUnrecorded: 'lease-unrecorded',
  /** v0.7: the running proxy refused the renewed value (`Proxy.renew`). */
  proxyRenew: 'proxy-renew',
} as const;

/** A lease refused; `rule` is one of `LEASE_RULES` and the message never holds the value. */
export class LeaseRefused extends Error {
  override readonly name = 'LeaseRefused';
  constructor(readonly rule: string) {
    super(`lease refused: ${rule}`);
  }
}

/** Reads the key file's value (`readModelKey` by default; tests pass a fixture). */
export type ModelKeyReader = (file: string) => Promise<string>;

const KEY_FILE_MAX_BYTES = 8192;

/**
 * The key file's value: a regular file (not a symlink), mode 0600 or stricter, 1 to 8192 bytes,
 * with at most one trailing newline removed. Throws `LeaseRefused` with a fixed code only.
 */
export async function readModelKey(file: string): Promise<string> {
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(file);
  } catch {
    throw new LeaseRefused(LEASE_RULES.keyUnreadable);
  }
  if (!st.isFile() || st.size < 1 || st.size > KEY_FILE_MAX_BYTES) throw new LeaseRefused(LEASE_RULES.keyUnreadable);
  if ((st.mode & 0o077) !== 0) throw new LeaseRefused(LEASE_RULES.keyFileMode);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new LeaseRefused(LEASE_RULES.keyUnreadable);
  }
  const value = text.replace(/\r?\n$/, '');
  if (value.length === 0) throw new LeaseRefused(LEASE_RULES.keyUnreadable);
  return value;
}

/**
 * The key's value after every check a start makes (the deployment names one, the file reads, the
 * route accepts its form). Used by the start checks (a queued run stays queued) and by `issue`.
 */
export async function checkedModelKey(
  deploy: DeployConfig | null | undefined,
  route: KeyRoute,
  secretRef: string | null,
  readKey: ModelKeyReader,
): Promise<string> {
  const mk = deploy?.modelKey;
  if (!mk) throw new LeaseRefused(LEASE_RULES.noModelKey);
  if (secretRef !== null && mk.secretRef !== secretRef) throw new LeaseRefused(LEASE_RULES.secretRefMismatch);
  let value: string;
  try {
    value = await readKey(mk.file);
  } catch (err) {
    throw err instanceof LeaseRefused ? err : new LeaseRefused(LEASE_RULES.keyUnreadable);
  }
  let refused: unknown;
  try {
    refused = route.checkKey(value);
  } catch {
    refused = true;
  }
  if (refused) throw new LeaseRefused(LEASE_RULES.keyForm);
  return value;
}

/** Sleeps `ms` or until `signal` aborts (then resolves early). */
export type LeaseSleep = (ms: number, signal: AbortSignal) => Promise<void>;

/** The default sleep: an unref'd timer, so a pending renewal never keeps the process up. */
export const timerSleep: LeaseSleep = (ms, signal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    t.unref();
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });

export interface LeaseOptions {
  readKey?: ModelKeyReader;
  sleep?: LeaseSleep;
  /** Default `CREDENTIAL_LEASE_MS` (60 minutes). */
  leaseMs?: number;
}

export interface LeaseRequest {
  route: KeyRoute;
  rule: ModelRule;
  /** Null: triage or a session review (no run row). */
  runId: string | null;
  stepId: string;
  /** False once renewing would outlast the run's time left: the lease then lapses with the step. */
  mayRenew: () => boolean;
  /** A renewal failed (`LEASE_RULES` code): the caller ends the step. Called at most once. */
  onLost: (rule: string) => void;
  /**
   * v0.7 (request V7-6 #3): hands a renewed value to the running proxy (`Proxy.renew`). A throw is
   * a failed renewal (`proxy-renew`): the step ends. Absent: the proxy keeps its first value.
   */
  onRenew?: (secrets: Readonly<Record<string, string>>) => Promise<void>;
}

/** A live lease: `secrets` goes to `Proxy.start` once; `end` stops renewals and ends the record. */
export interface StepLease {
  readonly secrets: Readonly<Record<string, string>>;
  /** Issues so far (the first one included). */
  readonly issues: () => number;
  /** Idempotent; never throws. */
  end(): Promise<void>;
}

type LeaseCtx = Pick<ServiceContext, 'store' | 'config' | 'log'>;

/**
 * Issues the step's lease: the checked key as `{ [rule.secretRef]: value }`, its issue recorded
 * first (no record, no key). Renews every `leaseMs` while `mayRenew()` holds: re-reads and
 * re-checks the key and records the new issue; a failure calls `onLost` and renews no more.
 */
export async function issueLease(ctx: LeaseCtx, r: LeaseRequest, o: LeaseOptions = {}): Promise<StepLease> {
  const readKey = o.readKey ?? readModelKey;
  const sleep = o.sleep ?? timerSleep;
  const leaseMs = o.leaseMs ?? CREDENTIAL_LEASE_MS;
  const name = r.rule.secretRef;
  const value = await checkedModelKey(ctx.config.deploy, r.route, name, readKey);
  const record = async () => {
    try {
      await ctx.store.issueLease({ runId: r.runId, stepId: r.stepId, name, host: r.rule.host });
    } catch {
      throw new LeaseRefused(LEASE_RULES.leaseUnrecorded);
    }
  };
  await record();
  let issues = 1;
  const stop = new AbortController();
  // A sleep that ignores the signal (a fake clock's) still ends with the lease.
  const aborted = new Promise<void>((resolve) =>
    stop.signal.addEventListener('abort', () => resolve(), { once: true }),
  );
  const renewals = (async () => {
    for (;;) {
      await Promise.race([sleep(leaseMs, stop.signal), aborted]);
      if (stop.signal.aborted || !r.mayRenew()) return;
      try {
        const renewed = await checkedModelKey(ctx.config.deploy, r.route, name, readKey);
        if (stop.signal.aborted) return;
        await record();
        issues += 1;
        if (r.onRenew) {
          try {
            await r.onRenew(Object.freeze({ [name]: renewed }));
          } catch {
            throw new LeaseRefused(LEASE_RULES.proxyRenew);
          }
        }
      } catch (err) {
        if (stop.signal.aborted) return;
        const rule = err instanceof LeaseRefused ? err.rule : LEASE_RULES.leaseUnrecorded;
        ctx.log.error('run.lease_renewal_failed', { stepId: r.stepId, rule });
        r.onLost(rule);
        return;
      }
    }
  })();
  let ended: Promise<void> | null = null;
  return {
    secrets: Object.freeze({ [name]: value }),
    issues: () => issues,
    end() {
      ended ??= (async () => {
        stop.abort();
        await renewals.catch(() => undefined);
        try {
          await ctx.store.endLeases(r.stepId);
        } catch {
          ctx.log.error('run.lease_end_unrecorded', { stepId: r.stepId });
        }
      })();
      return ended;
    },
  };
}
