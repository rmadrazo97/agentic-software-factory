// Test helpers: the seams FakeIdp (loaded by path: `@asf/mcp` imports api only, so the module
// name is not a static import here), a forge-like user check fed by it, and a stub invoker.
import { fileURLToPath } from 'node:url';
import {
  type ActionInput,
  type ActionInvoker,
  type ActionName,
  type ActionOutput,
  assertDoorHolds,
  type DoorKind,
  type InvokeCaller,
  type VerifiedUser,
} from '@asf/api';

export interface FakeIdpLike {
  readonly issuer: string;
  issued: number;
  setUser(u: VerifiedUser): void;
  close(): Promise<void>;
}

interface FakeIdpModule {
  FakeIdp: {
    start(o: {
      clientId: string;
      user: VerifiedUser;
      onIssue: (token: string, user: VerifiedUser, expiresAt: Date) => void;
      tokenTtlSeconds?: number;
      now?: () => Date;
    }): Promise<FakeIdpLike>;
  };
}

const FAKE_IDP_PATH = fileURLToPath(new URL('../../../seams/src/fakes/fake-idp.ts', import.meta.url));

/** A forge error as `Forge.verifyUserSession` throws it (`ForgeError`'s shape). */
export class FakeForgeError extends Error {
  constructor(readonly code: 'bad-token' | 'unavailable') {
    super(`forge: ${code}`);
  }
}

/**
 * Users the "forge" knows, by token, as `FakeForge.addUser` keeps them: `verifyUser` answers like
 * `FakeForge.verifyUserSession` (one `GET /user`; `bad-token` when unknown or expired).
 */
export class FakeUsers {
  readonly calls: string[] = [];
  down = false;
  private readonly users = new Map<string, { user: VerifiedUser; expiresAt: Date }>();

  constructor(private readonly now: () => Date) {}

  add(token: string, user: VerifiedUser, expiresAt: Date): void {
    this.users.set(token, { user, expiresAt });
  }

  expire(token: string): void {
    const u = this.users.get(token);
    if (u) u.expiresAt = new Date(0);
  }

  readonly verifyUser = async (token: string): Promise<VerifiedUser> => {
    this.calls.push(token);
    if (this.down) throw new FakeForgeError('unavailable');
    const u = this.users.get(token);
    if (!u || u.expiresAt.getTime() <= this.now().getTime()) throw new FakeForgeError('bad-token');
    return { ...u.user };
  };
}

export async function startFakeIdp(o: {
  clientId: string;
  user: VerifiedUser;
  users: FakeUsers;
  now: () => Date;
  tokenTtlSeconds?: number;
}): Promise<FakeIdpLike> {
  const mod = (await import(/* @vite-ignore */ FAKE_IDP_PATH)) as FakeIdpModule;
  return mod.FakeIdp.start({
    clientId: o.clientId,
    user: o.user,
    now: o.now,
    tokenTtlSeconds: o.tokenTtlSeconds,
    onIssue: (token, user, expiresAt) => o.users.add(token, user, expiresAt),
  });
}

export interface InvokerCall {
  name: ActionName;
  input: unknown;
  door: DoorKind;
  /** Only when the door set it (`/session`, the takeover marker's reader). */
  sessionUserId?: number;
}

/**
 * A stub of the service's `ActionInvoker`: records every call, runs the door check first as the
 * service does (`accept` from `mcp` throws `forbidden`), then answers from `answers`.
 */
export class StubInvoker implements ActionInvoker {
  readonly calls: InvokerCall[] = [];
  readonly answers: { [N in ActionName]?: (input: ActionInput<N>) => ActionOutput<N> | Promise<ActionOutput<N>> } = {};

  async call<N extends ActionName>(n: N, input: ActionInput<N>, caller: InvokeCaller): Promise<ActionOutput<N>> {
    this.calls.push({
      name: n,
      input,
      door: caller.door,
      ...(caller.sessionUserId !== undefined ? { sessionUserId: caller.sessionUserId } : {}),
    });
    assertDoorHolds(caller.door, n);
    const answer = this.answers[n] as ((i: ActionInput<N>) => ActionOutput<N> | Promise<ActionOutput<N>>) | undefined;
    if (!answer) throw new Error(`no stub answer for ${n}`);
    return answer(input);
  }

  names(): ActionName[] {
    return this.calls.map((c) => c.name);
  }
}
