// A stub of the service side of the page (`AcceptBackend`). Its `accept` makes the checks the real
// intake module makes (service/src/intake/accept.ts): typed key, latest draft version, snapshot
// hash, then the user token with one `GET /user` on the forge (here the fake IdP), owner only.
import { randomUUID } from 'node:crypto';
import { type ActionInput, type ActionOutput, ApiError, type BriefView, briefSha256, type DraftBrief } from '@asf/api';
import type { AcceptBackend, AcceptBriefView } from '../backend.js';

interface Item {
  app: string;
  credentials: string[];
  briefs: BriefView[];
}

export interface StubServiceOptions {
  owner: { id: number; login: string };
  /** The forge's `GET /user` base (the fake IdP's `apiBaseUrl`). */
  apiBaseUrl: string;
  /** The identity client a token must belong to. */
  identityClientId: string;
}

export class StubService implements AcceptBackend {
  private readonly items = new Map<string, Item>();
  /** Every call to `accept`, as received (the token included: tests check where it went). */
  readonly acceptCalls: ActionInput<'accept'>[] = [];
  /** Accepts that completed. */
  readonly accepted: { key: string; version: number; sha256: string; by: number }[] = [];
  /** Set to make `brief` throw (the factory is down). */
  down = false;
  /** Hook run inside `accept` before its checks (to change the brief in the race window). */
  beforeAccept: (() => void) | null = null;

  constructor(private readonly o: StubServiceOptions) {}

  addItem(key: string, app: string, body: DraftBrief, credentials: string[] = []): BriefView {
    const b = view(body, 1);
    this.items.set(key, { app, credentials, briefs: [b] });
    return b;
  }

  /** A new draft version (triage ran again): the shown one is superseded. */
  revise(key: string, body: DraftBrief): BriefView {
    const it = this.mustGet(key);
    const last = it.briefs[it.briefs.length - 1];
    if (last) last.status = 'superseded';
    const b = view(body, it.briefs.length + 1);
    it.briefs.push(b);
    return b;
  }

  /** Overwrites the latest brief's body in place (same version, new hash). */
  tamper(key: string, body: DraftBrief): void {
    const it = this.mustGet(key);
    const last = it.briefs[it.briefs.length - 1] as BriefView;
    it.briefs[it.briefs.length - 1] = { ...view(body, last.version), expiresAt: last.expiresAt };
  }

  /** Raw view override (to test that the page refuses what it cannot show). */
  rawView: ((key: string) => unknown) | null = null;

  async brief(key: string): Promise<AcceptBriefView | null> {
    if (this.down) throw new Error('down');
    if (this.rawView) return this.rawView(key) as AcceptBriefView;
    const it = this.items.get(key);
    if (!it) return null;
    const latest = it.briefs[it.briefs.length - 1] ?? null;
    return { key, app: it.app, brief: latest ? { ...latest } : null, credentials: [...it.credentials] };
  }

  async accept(input: ActionInput<'accept'>): Promise<ActionOutput<'accept'>> {
    this.acceptCalls.push({ ...input });
    this.beforeAccept?.();
    if (input.confirmKey !== input.key) throw new ApiError('refused', 'the typed key is not the key', 'key-mismatch');
    const it = this.items.get(input.key);
    if (!it) throw new ApiError('not-found', 'no such item');
    const b = it.briefs[it.briefs.length - 1];
    if (b?.status !== 'draft' || b.version !== input.version) {
      throw new ApiError(
        'conflict',
        'that brief version is no longer the draft; show the brief again',
        'stale-version',
      );
    }
    if (b.sha256 !== input.sha256) {
      throw new ApiError('conflict', 'the brief changed since it was shown; show it again', 'sha-mismatch');
    }
    const user = await this.verifyUserSession(input.userToken);
    if (!user) throw new ApiError('refused', 'the forge did not accept the user session; sign in again', 'bad-token');
    if (user.id !== this.o.owner.id) throw new ApiError('refused', 'only the configured owner can accept', 'not-owner');
    b.status = 'accepted';
    this.accepted.push({ key: input.key, version: b.version, sha256: b.sha256, by: user.id });
    return { key: input.key, runId: randomUUID(), state: 'queued' };
  }

  private async verifyUserSession(token: string): Promise<{ id: number; login: string } | null> {
    const res = await fetch(`${this.o.apiBaseUrl}/user`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    if (res.headers.get('x-oauth-client-id') !== this.o.identityClientId) return null;
    return (await res.json()) as { id: number; login: string };
  }

  private mustGet(key: string): Item {
    const it = this.items.get(key);
    if (!it) throw new Error(`no item ${key}`);
    return it;
  }
}

function view(body: DraftBrief, version: number): BriefView {
  return {
    ...body,
    version,
    status: 'draft',
    sha256: briefSha256(body),
    acceptable: true,
    expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  };
}
