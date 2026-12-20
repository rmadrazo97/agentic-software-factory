// The CI credential check (plan §11; invariant 14; decision D2). Fixed, fails closed. Runs the
// four rules against one app's repo at its protected head and returns `file:line rule fix`
// failures. Any read that fails is itself a failure (`data-unavailable`), never a pass.
// Decision 75: rule 2 per the app's `reviews` mark. `required` (the default): one approval and a
// code owner's review, as before. `optional` (only the factory's own Policy can mark it): the
// reviews may be relaxed, and then the default branch must still require a pull request and
// status checks and block force-push and deletion; the App stays off the bypass list and
// `CODEOWNERS` names the owner either way. A repo without required reviews passes only when marked.
// A marked repo's CODEOWNERS may give only its config to the owner (`.factory/`, `.github/`,
// `CODEOWNERS`) while code-owner review stays required; `* @owner` needs no code-owner review.
import { randomBytes } from 'node:crypto';
import type { AppReviews, Repo } from '@asf/api';
import { type BranchRules, type Forge, git, revParse } from '@asf/seams';
import { CODEOWNERS_PATHS, checkCodeowners, pickCodeowners } from './codeowners.js';
import { type CheckFailure, checkWorkflow, isWorkflowPath } from './workflows.js';

/** The empty tree's SHA: the `.github` tree of a head without a `.github` folder. */
export const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Pseudo-files for rules that read GitHub settings, not a file. */
export const SETTINGS_FILES = {
  installation: 'github:installation',
  rules: 'github:rulesets',
  probe: 'github:probe',
} as const;

export const SETTINGS_FIX = {
  'app-permission-administration': 'remove the Administration permission from the GitHub App',
  'app-permission-workflows': 'remove the Workflows permission from the GitHub App',
  'app-permission-actions': 'remove the Actions permission from the GitHub App (it could dispatch or re-run workflows)',
  'app-permission-secrets': 'remove the Secrets permission from the GitHub App',
  'installation-owner': "install the App only on this install's account (the owner's, or deploy.organisation)",
  'branch-requires-pr': 'apply ruleset 1 (pull request required on the default branch): poc-setup.sh --init-repo',
  'branch-approvals': 'require at least one approval in ruleset 1',
  'branch-code-owner-review': 'require code-owner review in ruleset 1',
  'branch-app-bypass': 'remove the App from every bypass list of ruleset 1',
  'branch-required-checks':
    'require status checks on the default branch (a repo marked reviews: optional needs them, decision 75)',
  'branch-force-push': 'block force pushes on the default branch (ruleset 1 non_fast_forward)',
  'branch-deletion': 'block deletion of the default branch (ruleset 1 deletion)',
  'probe-ref-created': 'apply ruleset 2 (restrict branch creation outside factory/**): poc-setup.sh --init-repo',
  'data-unavailable': 'make the repository and its settings readable by the App, then run the check again',
} as const;
type SettingsRule = keyof typeof SETTINGS_FIX;

function failure(file: string, rule: SettingsRule, line: number | null = null): CheckFailure {
  return { file, line, rule, fix: SETTINGS_FIX[rule] };
}

export interface CiCheckInput {
  forge: Forge;
  repo: Repo;
  owner: { login: string; id: number };
  /**
   * v0.8 (correctness review 1): the linked account (`account.ts`): on a client organisation the
   * installation is the organisation's, whose ID the config does not hold; then the repo's owner
   * login must be the organisation. Absent: the owner's own account (v0.1 to v0.7).
   */
  account?: { login: string; id: number | null };
  /**
   * Decision 75: the app's `Policy.apps.<name>.reviews` mark. Absent or `required`: one approval
   * and a code owner's review are required (as before).
   */
  reviews?: AppReviews;
  /**
   * Draft decision 94: the self-hosted runner labels the owner declared for this repo
   * (`Policy.ciRunners`), which rule 4 accepts. Absent or empty: only GitHub-hosted labels.
   */
  ciRunners?: readonly string[];
}

export interface CiCheckRun {
  /** The protected head the check read; null when it could not be read. */
  head: string | null;
  /** Tree SHA of `.github` at `head` (the empty tree when absent); null when unreadable. */
  treeSha: string | null;
  failures: CheckFailure[];
}

/** Reads the protected head and its `.github` tree SHA without running any rule (the cache key). */
export async function readProtectedTree(
  forge: Forge,
  repo: Repo,
): Promise<{ head: string; treeSha: string; gitDir: string } | null> {
  try {
    const { sha } = await forge.defaultBranch(repo);
    const { gitDir } = await forge.mirror(repo);
    // The mirror may lag the API by a push; a head it lacks is unreadable (fail closed).
    if ((await revParse(gitDir, sha)) !== sha) return null;
    const tree = await git(['rev-parse', '--verify', '--quiet', `${sha}:.github`], { gitDir, check: false });
    const treeSha = tree.code === 0 ? tree.stdout.trim() : EMPTY_TREE_SHA;
    if (tree.code === 0) {
      const type = await git(['cat-file', '-t', treeSha], { gitDir, check: false });
      if (type.stdout.trim() !== 'tree') return null;
    }
    return { head: sha, treeSha, gitDir };
  } catch {
    return null;
  }
}

export async function runCiCheck(
  i: CiCheckInput,
  read?: { head: string; treeSha: string; gitDir: string } | null,
): Promise<CiCheckRun> {
  const tree = read === undefined ? await readProtectedTree(i.forge, i.repo) : read;
  if (!tree) {
    return { head: null, treeSha: null, failures: [failure(SETTINGS_FILES.rules, 'data-unavailable')] };
  }
  const failures = [
    ...(await installationRule(i)),
    ...(await branchRule(i, tree.gitDir, tree.head)),
    ...(await probeRule(i)),
    ...(await workflowRule(tree.gitDir, tree.head, i.ciRunners ?? [])),
  ];
  return { head: tree.head, treeSha: tree.treeSha, failures };
}

// Rule 1: the installation holds no `administration`, `workflows`, `actions` or `secrets`
// permission (§11 table; review m4: with Actions the App could dispatch or re-run a workflow that
// rule 4 leaves out of scope), and is the owner's.
async function installationRule(i: CiCheckInput): Promise<CheckFailure[]> {
  const f = SETTINGS_FILES.installation;
  try {
    const inst = await i.forge.installation(i.repo);
    const out: CheckFailure[] = [];
    // Any level, even read, fails: the App must not hold these at all (§11).
    if ('administration' in inst.permissions) out.push(failure(f, 'app-permission-administration'));
    if ('workflows' in inst.permissions) out.push(failure(f, 'app-permission-workflows'));
    if ('actions' in inst.permissions) out.push(failure(f, 'app-permission-actions'));
    if ('secrets' in inst.permissions) out.push(failure(f, 'app-permission-secrets'));
    const account = i.account ?? i.owner;
    const inAccount =
      account.id === null ? i.repo.owner.toLowerCase() === account.login.toLowerCase() : inst.ownerId === account.id;
    if (!inAccount) out.push(failure(f, 'installation-owner'));
    return out;
  } catch {
    return [failure(f, 'data-unavailable')];
  }
}

/** The branch's rules require one approval and a code owner's review (§11 rule 2 as v0.1 has it). */
export function reviewsRequiredBy(rules: Pick<BranchRules, 'approvals' | 'codeOwnerReview'>): boolean {
  return rules.approvals >= 1 && rules.codeOwnerReview === true;
}

/**
 * Decision 75: the guards a review-optional repo's default branch keeps when its reviews are
 * relaxed (§11 rule 2 for such a repo): a pull request, at least one required status check,
 * force-push and deletion blocked. The App bypass and `CODEOWNERS` rules apply to every repo.
 */
export function relaxedRulesHold(rules: BranchRules): boolean {
  return (
    rules.requiresPR === true &&
    Array.isArray(rules.requiredChecks) &&
    rules.requiredChecks.length > 0 &&
    rules.blocksForcePush === true &&
    rules.blocksDeletion === true
  );
}

// Rule 2: ruleset 1 on the default branch, and CODEOWNERS at the protected head.
async function branchRule(i: CiCheckInput, gitDir: string, head: string): Promise<CheckFailure[]> {
  const f = SETTINGS_FILES.rules;
  const out: CheckFailure[] = [];
  let codeOwnerReview: boolean | null = null;
  try {
    const { name } = await i.forge.defaultBranch(i.repo);
    const rules = await i.forge.branchRules(i.repo, name);
    codeOwnerReview = rules.codeOwnerReview === true;
    if (rules.requiresPR !== true) out.push(failure(f, 'branch-requires-pr'));
    if (i.reviews !== 'optional') {
      if (!(rules.approvals >= 1)) out.push(failure(f, 'branch-approvals'));
      if (rules.codeOwnerReview !== true) out.push(failure(f, 'branch-code-owner-review'));
    } else if (!reviewsRequiredBy(rules)) {
      // Decision 75: reviews relaxed under the client's mark; what still guards the branch is required.
      const checks = rules.requiredChecks;
      if (!Array.isArray(checks) || checks.length === 0) out.push(failure(f, 'branch-required-checks'));
      if (rules.blocksForcePush !== true) out.push(failure(f, 'branch-force-push'));
      if (rules.blocksDeletion !== true) out.push(failure(f, 'branch-deletion'));
    }
    // `null` means the bypass list could not be read: fail closed.
    if (rules.appCanBypass !== false) out.push(failure(f, 'branch-app-bypass'));
  } catch {
    out.push(failure(f, 'data-unavailable'));
  }
  try {
    const files = new Map<string, Buffer | null>();
    for (const p of CODEOWNERS_PATHS) files.set(p, await readBlob(gitDir, head, p));
    out.push(...checkCodeowners(pickCodeowners(files), i.owner.login, i.reviews, codeOwnerReview));
  } catch {
    out.push(failure('CODEOWNERS', 'data-unavailable'));
  }
  return out;
}

// Rule 3: the App tries to create a ref outside `factory/**` and must be refused.
async function probeRule(i: CiCheckInput): Promise<CheckFailure[]> {
  const ref = `asf-probe/${randomBytes(6).toString('hex')}`;
  try {
    const r = await i.forge.probeRefCreate(i.repo, ref);
    return r === 'refused' ? [] : [failure(SETTINGS_FILES.probe, 'probe-ref-created')];
  } catch {
    return [failure(SETTINGS_FILES.probe, 'data-unavailable')];
  }
}

// Rule 4: every workflow at the protected head.
async function workflowRule(gitDir: string, head: string, runners: readonly string[]): Promise<CheckFailure[]> {
  const dir = await git(['cat-file', '-t', `${head}:.github/workflows`], { gitDir, check: false });
  if (dir.code === 0 && dir.stdout.trim() !== 'tree') {
    return [
      { file: '.github/workflows', line: null, rule: 'workflow-unparsable', fix: 'make .github/workflows a folder' },
    ];
  }
  const ls = await git(['ls-tree', '-z', head, '--', '.github/workflows/'], { gitDir, check: false });
  if (ls.code !== 0) return [failure('.github/workflows', 'data-unavailable')];
  const out: CheckFailure[] = [];
  for (const rec of ls.stdout.split('\0').filter(Boolean)) {
    const tab = rec.indexOf('\t');
    const [mode, type, sha] = rec.slice(0, tab).split(' ');
    const path = rec.slice(tab + 1);
    if (!isWorkflowPath(path)) continue;
    // A symlink or submodule where a workflow belongs cannot be read as one: fail closed.
    if (type !== 'blob' || mode === '120000' || !sha) {
      out.push({ file: path, line: null, rule: 'workflow-unparsable', fix: 'make the workflow a regular file' });
      continue;
    }
    const blob = await git(['cat-file', 'blob', sha], { gitDir, check: false });
    if (blob.code !== 0) {
      out.push(failure(path, 'data-unavailable'));
      continue;
    }
    out.push(...checkWorkflow(path, blob.stdoutBuffer.toString('utf8'), runners));
  }
  return out;
}

async function readBlob(gitDir: string, head: string, path: string): Promise<Buffer | null> {
  const t = await git(['cat-file', '-t', `${head}:${path}`], { gitDir, check: false });
  if (t.code !== 0) return null;
  if (t.stdout.trim() !== 'blob') return null;
  const r = await git(['cat-file', 'blob', `${head}:${path}`], { gitDir });
  return r.stdoutBuffer;
}

/** `file:line rule fix`, the one output format of the check (plan §11). */
export function formatCiFailure(f: CheckFailure): string {
  return `${f.file}:${f.line ?? 0} ${f.rule} ${f.fix}`;
}
