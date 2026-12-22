// The files setup hands to GitHub (plan §11): the three rulesets and the "new App" URL.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_URL_FILE, bypassFor, loadShippedRulesets, type Ruleset, rulesetApplies } from './testing/rulesets.js';

const rulesets = loadShippedRulesets();
function nth(i: number): Ruleset {
  const r = rulesets[i];
  if (!r) throw new Error(`ruleset ${i + 1} missing`);
  return r;
}
const defaultBranch = nth(0);
const otherBranches = nth(1);
const tags = nth(2);

describe('rulesets', () => {
  it('there are exactly three, all active, and none lets an App (Integration) bypass', () => {
    expect(rulesets.map((r) => r.name)).toEqual(['asf-default-branch', 'asf-other-branches', 'asf-tags']);
    for (const r of rulesets) {
      expect(r.enforcement).toBe('active');
      for (const b of r.bypass_actors ?? []) {
        expect(b).toMatchObject({ actor_type: 'RepositoryRole', actor_id: 5 });
      }
      expect(bypassFor(r, { kind: 'app', appId: 123 })).toBe('never');
    }
  });

  it('1: the default branch needs a PR, one approval and the code owner; admins bypass by PR only', () => {
    expect(defaultBranch.target).toBe('branch');
    expect(defaultBranch.conditions?.ref_name).toEqual({ include: ['~DEFAULT_BRANCH'], exclude: [] });
    const pr = defaultBranch.rules.find((r) => r.type === 'pull_request');
    expect(pr?.parameters).toMatchObject({
      required_approving_review_count: 1,
      require_code_owner_review: true,
      dismiss_stale_reviews_on_push: true,
    });
    expect(defaultBranch.bypass_actors).toEqual([
      { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' },
    ]);
    expect(bypassFor(defaultBranch, { kind: 'user', repositoryRoleId: 5 })).toBe('pull_requests_only');
    expect(bypassFor(defaultBranch, { kind: 'user', repositoryRoleId: 4 })).toBe('never');
  });

  it('2: every branch but the default and factory/** is locked; admins bypass', () => {
    expect(otherBranches.rules.map((r) => r.type).sort()).toEqual(['creation', 'deletion', 'update']);
    const applies = (ref: string) => rulesetApplies(otherBranches, ref, 'main');
    expect(applies('refs/heads/session/ASF-1')).toBe(true);
    expect(applies('refs/heads/asf-probe-1')).toBe(true);
    expect(applies('refs/heads/release')).toBe(true);
    expect(applies('refs/heads/main')).toBe(false);
    expect(applies('refs/heads/factory/ASF-1-r')).toBe(false);
    expect(applies('refs/heads/factory/a/b')).toBe(false);
    expect(applies('refs/heads/factoryx')).toBe(true);
    expect(applies('refs/tags/v1')).toBe(false);
    expect(bypassFor(otherBranches, { kind: 'user', repositoryRoleId: 5 })).toBe('always');
  });

  it('3: every tag is locked, so the App cannot start a release workflow', () => {
    expect(tags.target).toBe('tag');
    expect(tags.rules.map((r) => r.type).sort()).toEqual(['creation', 'deletion', 'update']);
    expect(rulesetApplies(tags, 'refs/tags/v1.0.0', 'main')).toBe(true);
    expect(rulesetApplies(tags, 'refs/heads/main', 'main')).toBe(false);
  });
});

describe('new App URL', () => {
  const raw = readFileSync(APP_URL_FILE, 'utf8').trim();
  const url = new URL(raw);

  it('is one line pointing at GitHub’s App registration page', () => {
    expect(raw.split('\n')).toHaveLength(1);
    expect(url.origin + url.pathname).toBe('https://github.com/settings/apps/new');
  });

  it('asks for exactly the permissions of §11, no webhook, private', () => {
    const permissionKeys = [
      'contents',
      'pull_requests',
      'statuses',
      'checks',
      'metadata',
      'administration',
      'workflows',
      'secrets',
      'actions',
      'issues',
      'deployments',
      'environments',
      'pages',
      'packages',
      'members',
    ];
    const asked = Object.fromEntries([...url.searchParams].filter(([k]) => permissionKeys.includes(k)));
    expect(asked).toEqual({
      contents: 'write',
      pull_requests: 'write',
      issues: 'write',
      statuses: 'write',
      checks: 'read',
      metadata: 'read',
    });
    expect(url.searchParams.get('webhook_active')).toBe('false');
    expect(url.searchParams.get('public')).toBe('false');
    expect(url.searchParams.getAll('events[]')).toEqual([]);
    for (const k of url.searchParams.keys()) {
      expect([
        'description',
        'url',
        'public',
        'webhook_active',
        'request_oauth_on_install',
        ...permissionKeys,
      ]).toContain(k);
    }
  });
});
