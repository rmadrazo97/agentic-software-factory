// Test only: evaluates GitHub ruleset JSON (the shape `core/github/rulesets/*.json` uses) the way
// GitHub does for the parts the PoC relies on: ref-name conditions, which rules apply to a ref,
// and what bypass the calling actor holds.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface RulesetRule {
  type: string;
  parameters?: Record<string, unknown>;
}

export interface BypassActor {
  actor_id: number | null;
  actor_type: 'RepositoryRole' | 'Integration' | 'OrganizationAdmin' | 'Team' | 'DeployKey';
  bypass_mode: 'always' | 'pull_request';
}

export interface RulesetJson {
  name: string;
  target: 'branch' | 'tag' | 'push';
  enforcement: 'active' | 'evaluate' | 'disabled';
  conditions?: { ref_name?: { include: string[]; exclude: string[] } };
  bypass_actors?: BypassActor[];
  rules: RulesetRule[];
}

export interface Ruleset extends RulesetJson {
  id: number;
}

/** `core/github/rulesets/`, from this file (`packages/forge-github/src/testing/`). */
export const RULESETS_DIR = fileURLToPath(new URL('../../../../github/rulesets/', import.meta.url));
export const APP_URL_FILE = fileURLToPath(new URL('../../../../github/app-url.txt', import.meta.url));

/** The shipped rulesets, in file order, with IDs 1, 2, 3, … */
export function loadShippedRulesets(dir = RULESETS_DIR): Ruleset[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f, i) => ({ id: i + 1, ...(JSON.parse(readFileSync(join(dir, f), 'utf8')) as RulesetJson) }));
}

/** fnmatch as GitHub uses it for ref names: `*` within a segment, `**` across segments. */
export function refPatternMatches(pattern: string, ref: string): boolean {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] as string;
    if (c === '*' && pattern[i + 1] === '*') {
      re += '.*';
      i++;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`).test(ref);
}

function patternMatches(p: string, ref: string, defaultBranch: string): boolean {
  if (p === '~ALL') return true;
  if (p === '~DEFAULT_BRANCH') return ref === `refs/heads/${defaultBranch}`;
  return refPatternMatches(p, ref);
}

/** Whether an active ruleset applies to a full ref name (`refs/heads/x`, `refs/tags/v1`). */
export function rulesetApplies(rs: Ruleset, ref: string, defaultBranch: string): boolean {
  if (rs.enforcement !== 'active') return false;
  if (rs.target === 'branch' && !ref.startsWith('refs/heads/')) return false;
  if (rs.target === 'tag' && !ref.startsWith('refs/tags/')) return false;
  const c = rs.conditions?.ref_name;
  if (!c) return false;
  const inc = c.include.some((p) => patternMatches(p, ref, defaultBranch));
  const exc = c.exclude.some((p) => patternMatches(p, ref, defaultBranch));
  return inc && !exc;
}

export type Actor = { kind: 'app'; appId: number } | { kind: 'user'; repositoryRoleId: number | null };

/** `current_user_can_bypass` for `actor` (GitHub's view of the caller). */
export function bypassFor(rs: Ruleset, actor: Actor): 'always' | 'pull_requests_only' | 'never' {
  for (const b of rs.bypass_actors ?? []) {
    const hit =
      (actor.kind === 'app' && b.actor_type === 'Integration' && b.actor_id === actor.appId) ||
      (actor.kind === 'user' && b.actor_type === 'RepositoryRole' && b.actor_id === actor.repositoryRoleId);
    if (hit) return b.bypass_mode === 'always' ? 'always' : 'pull_requests_only';
  }
  return 'never';
}
