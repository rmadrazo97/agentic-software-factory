// The `pam_exec` session hook's record (plan v0.8 3.1, operator model "Who emits operator.access").
// The hook (`core/deploy/hook/asf-session-hook`, installed by `deploy/install.sh`) writes one line
// per session open and close to the service's Unix socket:
//
//   asf-access v1 <open|close> <YYYY-MM-DDTHH:MM:SSZ> <os user> <pam service> <session pid>
//
// Fixed fields, single spaces, printable ASCII, at most 256 bytes. The parser is the gate: anything
// else is `unreadable`, and still recorded. The hook can be silenced by root, so the cloud audit
// log stays the record that counts; this is the digest's view. Decision 62: there is no OS user of
// ours, and a pass logs in as the host's own login user, as the client's people do; the hook logs
// every session alike. Whether a session was ours is the cloud audit log's to say (the grant's role
// and session name); `sessionGrants` lines the sessions up with the grant windows for that check.

import {
  type AccessAccount,
  HOOK_SERVICES,
  type HookService,
  MAX_SESSION_PID,
  type OperatorAccessData,
  type OperatorSessionRow,
} from '@asf/api';
import { type Grant, grantStatus } from './grant.js';
import { ok, type Result, refuse } from './result.js';
import type { GrantScope } from './types.js';

export const HOOK_LINE_MAX_BYTES = 256;
/** The hook and the service read one host clock; a line further off than this is replayed or forged. */
export const HOOK_MAX_SKEW_SECONDS = 120;

export interface HookRecord {
  kind: 'open' | 'close';
  at: Date;
  /** The raw OS user. Never stored: `toAccessEvent` keeps only its class. */
  osUser: string;
  service: string;
  session: number;
}

const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const OS_USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const SERVICE = /^[a-z][a-z0-9-]{0,31}$/;
const PID = /^[1-9][0-9]{0,6}$/;

/** Parses one hook line. Accepts a string or the socket's bytes. */
export function parseHookLine(raw: string | Uint8Array): Result<HookRecord> {
  const bytes = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : Buffer.from(raw);
  if (bytes.length > HOOK_LINE_MAX_BYTES) return refuse('hook-line-unreadable', 'too long');
  let end = bytes.length;
  if (end > 0 && bytes[end - 1] === 0x0a) end -= 1;
  for (let i = 0; i < end; i++) {
    const b = bytes[i] as number;
    if (b < 0x20 || b > 0x7e) return refuse('hook-line-unreadable', 'not printable ASCII');
  }
  const parts = bytes.subarray(0, end).toString('ascii').split(' ');
  if (parts.length !== 7) return refuse('hook-line-unreadable', 'not seven fields');
  const [magic, version, kind, at, osUser, service, session] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  if (magic !== 'asf-access' || version !== 'v1') return refuse('hook-line-unreadable', 'not an asf-access v1 line');
  if (kind !== 'open' && kind !== 'close') return refuse('hook-line-unreadable', 'kind');
  if (!AT.test(at)) return refuse('hook-line-unreadable', 'time');
  const when = new Date(at);
  if (Number.isNaN(when.getTime()) || when.toISOString().replace('.000Z', 'Z') !== at) {
    return refuse('hook-line-unreadable', 'time');
  }
  if (!OS_USER.test(osUser)) return refuse('hook-line-unreadable', 'user');
  if (!SERVICE.test(service)) return refuse('hook-line-unreadable', 'service');
  if (!PID.test(session) || Number(session) > MAX_SESSION_PID) return refuse('hook-line-unreadable', 'session');
  return ok({ kind, at: when, osUser, service, session: Number(session) });
}

/** The OS account as a class, never its name: `root`, or `other` (every other login). */
export function userClass(osUser: string): AccessAccount {
  return osUser === 'root' ? 'root' : 'other';
}

function serviceName(service: string): HookService {
  return (HOOK_SERVICES as readonly string[]).includes(service) ? (service as HookService) : 'other';
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * The `operator.access` data for one received line. Never refuses: a line that does not parse, or
 * whose time is off by more than the skew, becomes `unreadable` at the receive time, so the service
 * writes a row for every report the hook makes (inv-84).
 */
export function toAccessEvent(raw: string | Uint8Array, receivedAt: Date): OperatorAccessData {
  const parsed = parseHookLine(raw);
  if (!parsed.ok) return { kind: 'unreadable', at: iso(receivedAt) };
  const r = parsed.value;
  if (Math.abs(r.at.getTime() - receivedAt.getTime()) > HOOK_MAX_SKEW_SECONDS * 1000) {
    return { kind: 'unreadable', at: iso(receivedAt) };
  }
  return {
    kind: r.kind,
    at: iso(r.at),
    account: userClass(r.osUser),
    service: serviceName(r.service),
    session: r.session,
  };
}

/**
 * Pairs open and close events into digest lines, oldest first. A close matches the latest unmatched
 * open with the same session, user and service; a close with no open and an open with no close each
 * still get a line. Every `unreadable` event is its own line.
 */
export function pairSessions(events: readonly OperatorAccessData[]): OperatorSessionRow[] {
  const sorted = [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const rows: OperatorSessionRow[] = [];
  const open = new Map<string, OperatorSessionRow[]>();
  for (const e of sorted) {
    if (e.kind === 'unreadable') {
      rows.push({ account: null, service: null, openedAt: e.at, closedAt: null, minutes: null, unreadable: true });
      continue;
    }
    const key = `${e.session}|${e.account}|${e.service}`;
    if (e.kind === 'open') {
      const row: OperatorSessionRow = {
        account: e.account,
        service: e.service,
        openedAt: e.at,
        closedAt: null,
        minutes: null,
        unreadable: false,
      };
      rows.push(row);
      open.set(key, [...(open.get(key) ?? []), row]);
      continue;
    }
    const pending = open.get(key);
    const row = pending?.pop();
    if (row?.openedAt) {
      row.closedAt = e.at;
      row.minutes = Math.round((Date.parse(e.at) - Date.parse(row.openedAt)) / 60_000);
    } else {
      rows.push({
        account: e.account,
        service: e.service,
        openedAt: null,
        closedAt: e.at,
        minutes: null,
        unreadable: false,
      });
    }
  }
  return rows;
}

/** One host session open (or unreadable report) beside the client's grants active at that time. */
export interface SessionGrantRow {
  at: string;
  /** Null for an unreadable report. */
  account: AccessAccount | null;
  unreadable: boolean;
  /**
   * The client's grants active when the session opened: the grant ID is the cloud role's session
   * name and the scope its role (`asf-operator-read` / `-write`). Empty: no pass was open, so the
   * session was not ours, or the audit log shows one that should not exist.
   */
  grants: { id: string; scope: GrantScope }[];
}

/**
 * Lines up the host's session opens with the client's grant windows, for the digest's cross-check
 * against the cloud audit log and the 90-day drill. It judges nothing: the hook cannot tell our
 * session from the client's (decision 62), so a session inside a window is matched in the audit log
 * by the grant's role session, and an unreadable report is always listed.
 */
export function sessionGrants(
  events: readonly OperatorAccessData[],
  grants: readonly Grant[],
  clientId: string,
): SessionGrantRow[] {
  const out: SessionGrantRow[] = [];
  for (const e of events) {
    if (e.kind === 'unreadable') {
      out.push({ at: e.at, account: null, unreadable: true, grants: [] });
      continue;
    }
    if (e.kind !== 'open') continue;
    const at = new Date(e.at);
    const active = grants
      .filter((g) => g.request.clientId === clientId && grantStatus(g, at) === 'active')
      .map((g) => ({ id: g.request.id, scope: g.request.scope }));
    out.push({ at: e.at, account: e.account, unreadable: false, grants: active });
  }
  return out;
}
