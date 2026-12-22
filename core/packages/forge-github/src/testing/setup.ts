// Test only: one emulator, one repo and the adapter pointed at both.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repo } from '@asf/seams';
import { GitHubForge } from '../forge.js';
import type { GitHubForgeOptions } from '../options.js';
import { GitHubEmulator } from './emulator.js';
import type { Ruleset } from './rulesets.js';

export const OWNER = { login: 'owner', id: 1001 } as const;
export const OWNER_TOKEN = 'ghu_ownerDeviceFlowToken0001';

export interface TestEnv {
  emu: GitHubEmulator;
  forge: GitHubForge;
  repo: Repo;
  mirrorRoot: string;
  /** The default branch head after setup. */
  initial: string;
  cleanup(): Promise<void>;
}

export async function makeEnv(
  o: {
    pageSize?: number;
    collaboratorsPageSize?: number;
    rulesets?: Ruleset[];
    forge?: Partial<GitHubForgeOptions>;
    files?: Record<string, string>;
  } = {},
): Promise<TestEnv> {
  const emu = new GitHubEmulator({ pageSize: o.pageSize ?? 2, collaboratorsPageSize: o.collaboratorsPageSize });
  await emu.start();
  const mirrorRoot = await mkdtemp(join(tmpdir(), 'asf-mirrors-'));
  const repo = { owner: OWNER.login, name: 'app' };
  emu.addUser(OWNER_TOKEN, { ...OWNER, roleId: 5 });
  const initial = await emu.addRepo(
    repo,
    o.files ?? { 'README.md': 'hello\n', 'src/a.ts': 'export const a = 1;\n', CODEOWNERS: `* @${OWNER.login}\n` },
    { ownerId: OWNER.id, rulesets: o.rulesets },
  );
  const forge = new GitHubForge({
    appId: emu.appId,
    privateKey: emu.privateKey,
    clientId: emu.clientId,
    identityClient: { clientId: emu.identityClientId, kind: 'github-app' },
    mirrorRoot,
    gitBaseUrl: emu.gitUrl,
    retries: 0,
    throttle: false,
    ...o.forge,
  });
  return {
    emu,
    forge,
    repo,
    mirrorRoot,
    initial,
    cleanup: async () => {
      await emu.stop();
      await rm(mirrorRoot, { recursive: true, force: true });
    },
  };
}
