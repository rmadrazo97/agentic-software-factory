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
  type SandboxToolSink,
  type StepKind,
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

// v0.6: the real sink of the four sandbox tools (`@asf/seat-box`'s `SandboxTools` over the seams
// `FakeSandbox`), loaded by path for the door's inv-56 tests only, as the FakeIdp above.
const SEAT_BOX_PATH = fileURLToPath(new URL('../../../seat-box/src/index.ts', import.meta.url));
const SEAMS_FAKES_PATH = fileURLToPath(new URL('../../../seams/src/fakes/index.ts', import.meta.url));
const SEAMS_PATH = fileURLToPath(new URL('../../../seams/src/index.ts', import.meta.url));

/** The few members of a seams `SandboxHandle` the tests use. */
export interface MicroVmHandle {
  runId: string;
  stepId: string;
}

/** A microVM step with a worktree, and the real tool sink bound to it by run-token hash. */
export interface SeatToolsRig {
  sink: SandboxToolSink;
  /** Creates a step whose worktree holds `files`; binds `tokenHash` to it; returns its worktree folder and unbind. */
  step(tokenHash: string, kind: StepKind, files: Record<string, string>): Promise<{ dir: string; unbind: () => void }>;
  cleanup(): Promise<void>;
}

interface SeatBoxModule {
  SandboxTools: new (o: {
    sandbox: unknown;
  }) => SandboxToolSink & {
    bind(hash: string, b: { handle: MicroVmHandle; kind: StepKind; env: Record<string, string> }): () => void;
  };
  SeatGuardedSandbox: new (inner: unknown, o: { seat: { host: string; port: number } }) => unknown;
}
interface SeamsFakesModule {
  FakeSandbox: new (o: {
    delivers: { isolation: string; egress: string };
  }) => {
    create(runId: string, stepId: string, o: object): Promise<MicroVmHandle>;
    putFiles(h: MicroVmHandle, tar: unknown, dirRel: string): Promise<void>;
    pathOf(h: MicroVmHandle): string;
    cleanup(): Promise<void>;
  };
}
interface SeamsModule {
  tarFromFiles(files: Record<string, string>): unknown;
  STEP_DIRS: { worktree: string };
}

export async function startSeatToolsRig(): Promise<SeatToolsRig> {
  const seatBox = (await import(/* @vite-ignore */ SEAT_BOX_PATH)) as SeatBoxModule;
  const fakes = (await import(/* @vite-ignore */ SEAMS_FAKES_PATH)) as SeamsFakesModule;
  const seams = (await import(/* @vite-ignore */ SEAMS_PATH)) as SeamsModule;
  const vm = new fakes.FakeSandbox({ delivers: { isolation: 'vm', egress: 'package-mirrors' } });
  const tools = new seatBox.SandboxTools({
    sandbox: new seatBox.SeatGuardedSandbox(vm, { seat: { host: '127.0.0.1', port: 7470 } }),
  });
  let n = 0;
  return {
    sink: tools,
    async step(tokenHash, kind, files) {
      const handle = await vm.create(`rig-run-${++n}`, 's1', {});
      await vm.putFiles(handle, seams.tarFromFiles(files), seams.STEP_DIRS.worktree);
      const env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/nonexistent', LANG: 'C.UTF-8' };
      const unbind = tools.bind(tokenHash, { handle, kind, env });
      return { dir: `${vm.pathOf(handle)}/${seams.STEP_DIRS.worktree}`, unbind };
    },
    cleanup: () => vm.cleanup(),
  };
}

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
  /** Remote MCP door: only when the door set it (the public listener), with the verified user. */
  remote?: true;
  user?: VerifiedUser;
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
      ...(caller.remote !== undefined ? { remote: caller.remote, ...(caller.user ? { user: caller.user } : {}) } : {}),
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
