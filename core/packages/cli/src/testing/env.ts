// A test home (0600 API token, service.yaml), a stub server, captured output, scripted answers
// and a controllable clock. Test code only.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StartDeps, StartOptions } from '@asf/launcher';
import type { CliDeps, DeviceFlow, SpecExplain, SpecLock, SpecValidate, StartSession } from '../deps.js';
import { makeGit } from '../git.js';
import { main } from '../program.js';
import { fakeSpecExplain } from './spec-explain.js';
import { testSpecLock } from './spec-lock.js';
import { type StubServer, startStubServer } from './stub-server.js';

export const API_TOKEN = 'asf-api-token-for-tests';
/** The identity-only client (review M1). */
export const CLIENT_ID = 'Iv1.0123456789abcdef';
/** The factory App's client: the device flow must never use it. */
export const FACTORY_CLIENT_ID = 'Iv1.factoryapp000000';

export interface TestEnv {
  home: string;
  server: StubServer;
  deps: CliDeps;
  out: string[];
  err: string[];
  /** Answers the prompt gives, in order; null = input ended. */
  answers: (string | null)[];
  prompts: string[];
  clock: { now: Date; advance(ms: number): void };
  deviceFlows: { clientId: string; kind: string }[];
  launches: { opts: StartOptions; deps: StartDeps }[];
  scripts: { path: string; args: readonly string[] }[];
  run(...argv: string[]): Promise<number>;
  stdout(): string;
  stderr(): string;
  cleanup(): Promise<void>;
}

export interface TestEnvOptions {
  origin?: string | null;
  head?: string | null;
  deviceFlow?: DeviceFlow;
  validate?: SpecValidate;
  launcher?: StartSession;
  upScript?: string | null;
  scriptExit?: number;
  writeServiceConfig?: boolean;
  /** Whether stdin and stdout are terminals (default true). */
  interactive?: boolean;
  /** `readLock` and `treeHash` for `install` (default: the contract double). */
  specLock?: SpecLock;
  /** `explain` (default: the contract double of `spec-explain.ts`). */
  explain?: SpecExplain;
  /** The host environment the CLI sees (default empty). */
  env?: Record<string, string>;
  /** Extra environment for the real git `install` runs (e.g. an `insteadOf` rewrite). */
  gitEnv?: Record<string, string>;
  /**
   * AU-14: true prints the top-down verdict and summary, as a person's terminal does. Default
   * false: `ASF_DETAIL=1`, the full output every test before AU-14 reads (unchanged by AU-14).
   */
  topDown?: boolean;
}

export async function makeTestEnv(o: TestEnvOptions = {}): Promise<TestEnv> {
  const home = await mkdtemp(join(tmpdir(), 'asf-cli-'));
  const server = await startStubServer(API_TOKEN);
  const port = new URL(server.url).port;
  await mkdir(join(home, '.config/asf'), { recursive: true, mode: 0o700 });
  await writeFile(join(home, '.config/asf/api-token'), `${API_TOKEN}\n`, { mode: 0o600 });
  if (o.writeServiceConfig !== false) {
    await writeFile(
      join(home, '.config/asf/service.yaml'),
      `githubApp:\n  appId: 1\n  clientId: ${FACTORY_CLIENT_ID}\n  privateKeyPath: /nowhere/key.pem\n` +
        `identityApp:\n  clientId: ${CLIENT_ID}\nports:\n  api: ${port}\n  mcp: 1\n`,
      { mode: 0o600 },
    );
  }
  const out: string[] = [];
  const err: string[] = [];
  const answers: (string | null)[] = [];
  const prompts: string[] = [];
  const clock = {
    now: new Date('2026-11-30T10:00:00.000Z'),
    advance(ms: number) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
  };
  const deviceFlows: { clientId: string; kind: string }[] = [];
  const launches: { opts: StartOptions; deps: StartDeps }[] = [];
  const scripts: { path: string; args: readonly string[] }[] = [];
  let tokenN = 0;
  const fakeFlow: DeviceFlow = async ({ clientId, kind, onVerification }) => {
    deviceFlows.push({ clientId, kind });
    onVerification({
      verificationUri: 'https://github.com/login/device',
      userCode: 'ABCD-1234',
      expiresInSeconds: 900,
    });
    tokenN += 1;
    return { token: `ghu_testtoken${tokenN}`, expiresAt: new Date(clock.now.getTime() + 8 * 3600_000) };
  };

  const deps: CliDeps = {
    io: {
      out: (t) => out.push(t),
      err: (t) => err.push(t),
      prompt: async (q) => {
        prompts.push(q);
        return answers.length ? (answers.shift() ?? null) : null;
      },
      isInteractive: () => o.interactive !== false,
    },
    env: { ...(o.topDown ? {} : { ASF_DETAIL: '1' }), ...o.env }, // AU-14
    homeDir: home,
    cwd: home,
    now: () => clock.now,
    sleep: async (ms) => clock.advance(ms),
    readOrigin: async () => (o.origin === undefined ? 'git@github.com:owner/my-app.git' : o.origin),
    readHead: async () => (o.head === undefined ? 'b'.repeat(40) : o.head),
    deviceFlow: o.deviceFlow ?? fakeFlow,
    loadSpecLock: async () => o.specLock ?? testSpecLock,
    loadSpecExplain: async () => o.explain ?? fakeSpecExplain(),
    // The real git, isolated from the host's git configuration.
    git: makeGit({
      PATH: process.env.PATH,
      HOME: home,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      ...o.gitEnv,
    }),
    loadValidator: async () => {
      if (!o.validate) throw new Error('no validator in this test');
      return o.validate;
    },
    loadLauncher: async () =>
      o.launcher ??
      (async (opts, startDeps) => {
        launches.push({ opts, deps: startDeps });
        return {
          ok: true,
          worktree: '/tmp/my-app-ASF-2',
          branch: 'session/ASF-2',
          created: true,
          from: 'base',
          exitCode: 0,
          signal: null,
        };
      }),
    runScript: async (path, args) => {
      scripts.push({ path, args });
      return o.scriptExit ?? 0;
    },
    upScriptPath: async () => (o.upScript === undefined ? '/fake/scripts/poc.sh' : o.upScript),
    pollMs: 2000,
  };

  return {
    home,
    server,
    deps,
    out,
    err,
    answers,
    prompts,
    clock,
    deviceFlows,
    launches,
    scripts,
    run: (...argv) => main(argv, deps),
    stdout: () => out.join('\n'),
    stderr: () => err.join('\n'),
    cleanup: async () => {
      await server.close();
      await rm(home, { recursive: true, force: true });
    },
  };
}
