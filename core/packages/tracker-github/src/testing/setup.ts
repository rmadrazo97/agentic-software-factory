// Test only: one fake Issues server, the tracker repo, a second repo (for transfers) and the
// adapter pointed at them.
import type { Repo } from '@asf/seams';
import type { GitHubTrackerOptions } from '../options.js';
import { GitHubTracker } from '../tracker.js';
import { FakeIssuesServer, type Person, WEB } from './fake-issues-server.js';
import type { ContractAuthor, TrackerContractEnv } from './tracker-contract.js';

export const TRACKER: Repo = { owner: 'acme', name: 'tracker' };
export const ELSEWHERE: Repo = { owner: 'acme', name: 'elsewhere' };
export const MEMBER: Person = { id: 7001, login: 'alice' };
export const OWNER: Person = { id: 1001, login: 'owner' };
export const PR_URL = `${WEB}/acme/app/pull/12`;

export interface TestEnv {
  gh: FakeIssuesServer;
  tracker: GitHubTracker;
  make(o?: Partial<GitHubTrackerOptions>): GitHubTracker;
  cleanup(): Promise<void>;
}

export function makeEnv(o: { pageSize?: number; tracker?: Partial<GitHubTrackerOptions> } = {}): TestEnv {
  const gh = new FakeIssuesServer({ pageSize: o.pageSize ?? 2 });
  gh.start();
  gh.addRepo(TRACKER);
  gh.addRepo(ELSEWHERE);
  const make = (x: Partial<GitHubTrackerOptions> = {}): GitHubTracker =>
    new GitHubTracker({
      appId: gh.appId,
      privateKey: gh.privateKey,
      repo: TRACKER,
      retries: 0,
      throttle: false,
      ...o.tracker,
      ...x,
    });
  return {
    gh,
    tracker: make(),
    make,
    cleanup: async () => gh.stop(),
  };
}

const numberOf = (key: string): number => Number(key.slice(key.lastIndexOf('-') + 1));

/** The contract env for the GitHub adapter on the fake server. */
export function contractEnv(): TrackerContractEnv {
  const env = makeEnv();
  const { gh, tracker } = env;
  const file = async (a: ContractAuthor, t: { title: string; body: string }): Promise<string> => {
    let n: number;
    if (a.kind === 'person')
      n = gh.fileIssue(TRACKER, { id: a.forgeId, login: `u${a.forgeId}` }, { ...t, labels: ['factory'] });
    else if (a.kind === 'bot') {
      n = gh.fileIssue(
        TRACKER,
        { id: 990_001, login: 'renovate[bot]', type: 'Bot' },
        { ...t, labels: ['factory'], authorAssociation: 'OWNER' },
      );
    } else if (a.kind === 'app-on-behalf') {
      n = gh.fileIssue(
        TRACKER,
        { id: a.forgeId, login: `u${a.forgeId}` },
        { ...t, labels: ['factory'], viaAppId: 31337 },
      );
    } else n = gh.fileIssue(TRACKER, { id: 10137, login: 'ghost' }, { ...t, labels: ['factory'] });
    return `GH-${n}`;
  };
  return {
    tracker,
    file,
    complete: async (k) => gh.close(TRACKER, numberOf(k), 'completed', OWNER.id),
    cancel: async (k) => gh.close(TRACKER, numberOf(k), 'not_planned', OWNER.id),
    reopen: async (k) => gh.reopen(TRACKER, numberOf(k), OWNER.id),
    advance: () => gh.advance(3),
    prUrl: PR_URL,
    writtenText: () => gh.appWrittenText(),
    statusWritesByAdapter: () => gh.writes.filter((w) => w.method !== 'POST').length,
    cleanup: env.cleanup,
  };
}
