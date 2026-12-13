// sandboxVmContract (plan §4): the PoC VM's own guarantees. Needs root and `sshd` (the CI `checks`
// job sets ASF_ROOT_TESTS=1); skipped otherwise. There is no fake for it: it tests the VM.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SandboxRefused } from '../errors.js';
import { STEP_DIRS } from '../layout.js';
import { SANDBOX_CREATE_RULES } from '../rules.js';
import { tarFromFiles } from '../tar.js';
import type { Sandbox } from '../types.js';

export interface SandboxVmContractEnv {
  sandbox: Sandbox;
  /** The run user's home inside the VM, e.g. `/home/asf-run`. */
  home: string;
  /** Paths under `home` the runner keeps between steps (the login keep-list). Must be non-empty. */
  keepList: string[];
  /** The pinned harness binary (under `/opt/asf/harness/<version>/`). */
  harnessBinary: string;
  /** Writes a file at `relPath` under the run user's home, as a previous run could have. */
  plantInHome(relPath: string): Promise<void>;
  /** Whether `relPath` exists under the run user's home. */
  homeHas(relPath: string): Promise<boolean>;
  /** Leaves a run-user process alive outside any step (as an attacker would); returns a cleanup. */
  plantLeftoverProcess(): Promise<() => Promise<void>>;
  /** Opens a listener the runner's host probe would reach; returns a cleanup. */
  openHostProbe(): Promise<() => Promise<void>>;
  cleanup?: () => Promise<void>;
}

export const ROOT_TESTS_ENABLED = process.env.ASF_ROOT_TESTS === '1';

export function sandboxVmContract(name: string, make: () => Promise<SandboxVmContractEnv>): void {
  describe.skipIf(!ROOT_TESTS_ENABLED)(`sandboxVmContract: ${name}`, () => {
    let env: SandboxVmContractEnv;
    beforeAll(async () => {
      env = await make();
    });
    afterAll(async () => {
      await env?.cleanup?.();
    });
    const harnessExec = () => ({
      argv: [env.harnessBinary, '--version'],
      env: { PATH: '/usr/bin:/bin' },
      cwdRel: STEP_DIRS.worktree,
      timeoutMs: 30_000,
    });

    it('a file planted in ~/.claude/ is gone at the next exec; the keep-list survives', async () => {
      const sb = env.sandbox;
      const h = await sb.create(randomUUID(), randomUUID(), {});
      await sb.putFiles(h, tarFromFiles({ 'a.txt': 'a' }), STEP_DIRS.worktree);
      const planted = `.claude/planted-${randomUUID()}.json`;
      await env.plantInHome(planted);
      expect(await env.homeHas(planted)).toBe(true);
      expect((await sb.exec(h, harnessExec())).exitCode).toBe(0);
      expect(await env.homeHas(planted)).toBe(false);
      for (const k of env.keepList) expect(await env.homeHas(k), k).toBe(true);
      await sb.destroy(h);
    });

    it('refuses a binary outside the harness folder', async () => {
      const sb = env.sandbox;
      const h = await sb.create(randomUUID(), randomUUID(), {});
      await expect(
        sb.exec(h, {
          argv: ['/bin/sh', '-c', 'true'],
          env: { PATH: '/usr/bin:/bin' },
          cwdRel: STEP_DIRS.worktree,
          timeoutMs: 10_000,
        }),
      ).rejects.toThrow();
      const ok = await sb.exec(h, harnessExec());
      expect(ok.exitCode).toBe(0);
      await sb.destroy(h);
    });

    it('create refuses while a run-user process is left over', async () => {
      const stop = await env.plantLeftoverProcess();
      try {
        const err = await env.sandbox.create(randomUUID(), randomUUID(), {}).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(SandboxRefused);
        expect((err as SandboxRefused).refusals.map((r) => r.rule)).toContain(SANDBOX_CREATE_RULES.leftoverProcess);
      } finally {
        await stop();
      }
    });

    it('create refuses when the host probe connects', async () => {
      const stop = await env.openHostProbe();
      try {
        const err = await env.sandbox.create(randomUUID(), randomUUID(), {}).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(SandboxRefused);
        expect((err as SandboxRefused).refusals.map((r) => r.rule)).toContain(SANDBOX_CREATE_RULES.hostReachable);
      } finally {
        await stop();
      }
    });
  });
}
