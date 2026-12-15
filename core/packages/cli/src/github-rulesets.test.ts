// plan-ofs WP8b (§7.1 row 45): `factory github rulesets check|apply`, against a fake `gh` that
// answers from an in-memory set of live rulesets. Nothing reaches GitHub.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultRulesetsDir, readCommittedRulesets, rulesetDrift } from './commands/github-rulesets.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';

type Obj = Record<string, unknown>;
let t: TestEnv;
let live: Map<number, Obj>;
let calls: { args: readonly string[]; input?: string }[];
let nextId: number;

const REPO = 'octo/control';

async function committed(): Promise<Obj[]> {
  const dir = defaultRulesetsDir();
  return Promise.all(
    ['1-default-branch.json', '2-other-branches.json', '3-tags.json'].map(
      async (f) => JSON.parse(await readFile(join(dir, f), 'utf8')) as Obj,
    ),
  );
}

beforeEach(async () => {
  t = await makeTestEnv();
  live = new Map();
  calls = [];
  nextId = 100;
  t.deps.gh = async (args, input) => {
    calls.push(input === undefined ? { args } : { args, input });
    const path = args.find((a) => a.startsWith('repos/')) ?? '';
    const method = args.includes('-X') ? args[args.indexOf('-X') + 1] : 'GET';
    const one = /^repos\/octo\/control\/rulesets\/(\d+)$/.exec(path);
    if (method === 'GET' && path === `repos/${REPO}/rulesets`) {
      return { code: 0, stdout: JSON.stringify([...live].map(([id, b]) => ({ id, name: b.name }))), stderr: '' };
    }
    if (method === 'GET' && one) {
      const b = live.get(Number(one[1]));
      return b
        ? { code: 0, stdout: JSON.stringify({ id: Number(one[1]), ...b }), stderr: '' }
        : { code: 1, stdout: '', stderr: 'HTTP 404' };
    }
    if (method === 'POST' && path === `repos/${REPO}/rulesets`) {
      live.set(nextId++, JSON.parse(input ?? '{}') as Obj);
      return { code: 0, stdout: '{}', stderr: '' };
    }
    if (method === 'PUT' && one) {
      live.set(Number(one[1]), JSON.parse(input ?? '{}') as Obj);
      return { code: 0, stdout: '{}', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: `unexpected ${args.join(' ')}` };
  };
});
afterEach(async () => {
  await t.cleanup();
});

describe('plan-ofs WP8b: factory github rulesets', () => {
  it('reads the three committed rulesets', async () => {
    const r = await readCommittedRulesets(defaultRulesetsDir());
    expect(r.map((x) => x.name)).toEqual(['asf-default-branch', 'asf-other-branches', 'asf-tags']);
  });

  it('check: none live is three drifts (exit 1); apply creates them; check then passes; a second apply changes nothing', async () => {
    expect(await t.run('github', 'rulesets', 'check', REPO)).toBe(1);
    expect(t.stdout()).toContain('asf-default-branch: missing');
    expect(t.stderr()).toContain(`3 drifts from core/github/rulesets; factory github rulesets apply ${REPO}`);
    expect(await t.run('github', 'rulesets', 'apply', REPO)).toBe(0);
    expect(calls.filter((c) => c.args.includes('POST'))).toHaveLength(3);
    expect(await t.run('github', 'rulesets', 'check', REPO)).toBe(0);
    expect(t.stdout()).toContain('asf-tags: as committed (3-tags.json)');
    const before = calls.length;
    expect(await t.run('github', 'rulesets', 'apply', REPO)).toBe(0);
    expect(calls.slice(before).filter((c) => c.args.includes('-X'))).toEqual([]);
  });

  it('a weaker live ruleset is a drift; apply updates it in place (PUT, same id); stronger passes', async () => {
    const [main, other, tags] = (await committed()) as [Obj, Obj, Obj];
    const weak = structuredClone(main) as { rules: { type: string; parameters?: Obj }[] } & Obj;
    const pr = weak.rules.find((r) => r.type === 'pull_request') as { parameters: Obj };
    pr.parameters.required_approving_review_count = 0;
    pr.parameters.require_code_owner_review = false;
    pr.parameters.allowed_merge_methods = ['squash', 'merge'];
    weak.rules = weak.rules.filter((r) => r.type !== 'deletion');
    weak.bypass_actors = [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }];
    live.set(1, { ...weak, enforcement: 'active' });
    live.set(2, { ...other, enforcement: 'evaluate' });
    live.set(3, tags);
    expect(await t.run('github', 'rulesets', 'check', REPO)).toBe(1);
    const out = t.stdout();
    expect(out).toContain('asf-default-branch: rule deletion is missing');
    expect(out).toContain('asf-default-branch: rules.pull_request.required_approving_review_count is 0, below 1');
    expect(out).toContain('asf-default-branch: rules.pull_request.require_code_owner_review is false, not true');
    expect(out).toContain('asf-default-branch: rules.pull_request.allowed_merge_methods also allows "merge"');
    expect(out).toContain('asf-default-branch: bypass actor');
    expect(out).toContain('asf-other-branches: enforcement is "evaluate"');
    expect(await t.run('github', 'rulesets', 'apply', REPO)).toBe(0);
    expect(calls.filter((c) => c.args.includes('PUT')).map((c) => c.args.at(-3))).toEqual([
      `repos/${REPO}/rulesets/1`,
      `repos/${REPO}/rulesets/2`,
    ]);
    expect(await t.run('github', 'rulesets', 'check', REPO)).toBe(0);
    // Stronger than committed: more approvals and an extra rule pass.
    const strong = structuredClone(main) as { rules: { type: string; parameters?: Obj }[] } & Obj;
    (
      strong.rules.find((r) => r.type === 'pull_request') as { parameters: Obj }
    ).parameters.required_approving_review_count = 2;
    strong.rules.push({ type: 'required_signatures' });
    expect(
      rulesetDrift({ file: 'x', name: 'asf-default-branch', body: main as never }, {
        ...strong,
        enforcement: 'active',
      } as never),
    ).toEqual([]);
    // A committed false is not "anything passes": update_allows_fetch_and_merge true is weaker,
    // while a stricter-when-true key (review thread resolution) may be true.
    const loose = structuredClone(other) as { rules: { type: string; parameters?: Obj }[] } & Obj;
    (loose.rules.find((r) => r.type === 'update') as { parameters: Obj }).parameters.update_allows_fetch_and_merge =
      true;
    expect(rulesetDrift({ file: 'x', name: 'asf-other-branches', body: other as never }, loose as never)).toEqual([
      'asf-other-branches: rules.update.update_allows_fetch_and_merge is true, not false',
    ]);
    const threads = structuredClone(main) as { rules: { type: string; parameters?: Obj }[] } & Obj;
    (
      threads.rules.find((r) => r.type === 'pull_request') as { parameters: Obj }
    ).parameters.required_review_thread_resolution = true;
    expect(rulesetDrift({ file: 'x', name: 'asf-default-branch', body: main as never }, threads as never)).toEqual([]);
    // Bypass actors a non-admin cannot see: not compared, so a drift (fail closed).
    const { bypass_actors: _b, ...hidden } = main as Obj;
    expect(rulesetDrift({ file: 'x', name: 'asf-default-branch', body: main as never }, hidden as never)).toEqual([
      'asf-default-branch: bypass actors cannot be read (gh needs admin on the repository); not compared',
    ]);
    // GitHub's own key order (reversed objects throughout) is not a drift.
    const reorder = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(reorder)
        : v !== null && typeof v === 'object'
          ? Object.fromEntries(
              Object.entries(v)
                .reverse()
                .map(([k, x]) => [k, reorder(x)]),
            )
          : v;
    for (const c of [main, other, tags]) {
      const name = (c as { name: string }).name;
      expect(rulesetDrift({ file: 'x', name, body: c as never }, reorder(c) as never)).toEqual([]);
    }
  });

  it('refuses a bad repository name, and says so when gh cannot list (exit 2)', async () => {
    expect(await t.run('github', 'rulesets', 'check', 'not a repo')).toBe(2);
    t.deps.gh = async () => ({ code: 1, stdout: '', stderr: 'HTTP 403: Resource not accessible\n' });
    expect(await t.run('github', 'rulesets', 'check', REPO)).toBe(2);
    expect(t.stderr()).toContain('gh cannot list the rulesets of octo/control: HTTP 403: Resource not accessible');
  });
});
