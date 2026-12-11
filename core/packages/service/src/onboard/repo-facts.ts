// The service's own facts for levels 3 and 4 (onboarding §4; plan-v0.8 3.5). Read from the
// service's mirror of the new repo (workflows, `CODEOWNERS`) and from the forge (required checks,
// and identity's CI credential check, `gates/ci-check.ts`, which holds security's four CI checks:
// no secrets on `factory/**`, a read-only token, no self-hosted runner, no environment on pull
// request runs). Never from the step's report: an agent cannot report a gate as present. Files are
// data: YAML is parsed, never run. Anything unreadable or not understood fails its check.
import type { AppReviews, Repo } from '@asf/api';
import type { Forge } from '@asf/seams';
import { parse } from 'yaml';
import { runCiCheck } from '../gates/ci-check.js';
import { BlobReader, lsTree, MODE_GITLINK, MODE_LINK } from '../publish/git-objects.js';
import type { RepoFacts } from './levels.js';

/** Where GitHub reads `CODEOWNERS`, in its order: the first present file is the one used. */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;
const WORKFLOW_RE = /^\.github\/workflows\/[^/]+\.ya?ml$/;
/** A workflow or `CODEOWNERS` larger than this is not read: its checks fail. */
export const FACT_FILE_MAX_BYTES = 256 * 1024;
/**
 * Level 4 (onboarding §4): "contract or end-to-end checks are required status checks", by name.
 * *(ours)* A fixed pattern over the default branch's required check names.
 */
export const CONTRACT_CHECK_RE = /(^|[^a-z0-9])(contracts?|e2e|end-to-end|pact|openapi-diff)([^a-z0-9]|$)/i;
/**
 * v0.8 3.7 *(ours)*: a licence check of the repo's own, by a fixed pattern over workflow paths,
 * workflow text and required check names (the kit's own `licence-check` counts too).
 */
export const LICENCE_CHECK_RE = /licen[cs]e|scancode|fossa|dependency-review/i;
/** The pull request types a new or updated pull request sends. */
const EVERY_PR_TYPES = ['opened', 'synchronize', 'reopened'];

export interface WorkflowFile {
  path: string;
  /** Null: the file could not be read or is too large. */
  text: string | null;
}

/**
 * Onboarding §4, level 3: "CI runs on every PR". True when one readable workflow triggers on
 * `pull_request` with no branch or path filter, and with no `types` filter that drops a new or
 * updated pull request. Pure.
 */
export function ciOnEveryPr(files: readonly WorkflowFile[]): boolean {
  for (const f of files) {
    if (f.text === null) continue;
    let doc: unknown;
    try {
      doc = parse(f.text, { maxAliasCount: 0 });
    } catch {
      continue;
    }
    const on =
      typeof doc === 'object' && doc !== null && !Array.isArray(doc) ? (doc as Record<string, unknown>).on : undefined;
    if (on === 'pull_request') return true;
    if (Array.isArray(on) && on.includes('pull_request')) return true;
    if (isRecord(on) && Object.hasOwn(on, 'pull_request') && everyPr(on.pull_request)) return true;
  }
  return false;
}

function everyPr(filter: unknown): boolean {
  if (filter === null || filter === undefined) return true;
  if (!isRecord(filter)) return false;
  if (Object.keys(filter).some((k) => k !== 'types')) return false;
  const types = filter.types;
  if (types === undefined) return true;
  const list = typeof types === 'string' ? [types] : types;
  return Array.isArray(list) && EVERY_PR_TYPES.every((t) => list.includes(t));
}

const OWNER_RE = /^@[A-Za-z0-9-]+(\/[A-Za-z0-9._-]+)?$|^[^@\s]+@[^@\s]+$/;
const CATCH_ALL = ['*', '/*', '**', '/**'];

/**
 * Onboarding §4, level 3: "`CODEOWNERS` covers the app" (one root line satisfies it). A catch-all
 * pattern with at least one owner, and no later line without an owner (that would leave its paths
 * unowned: the last matching line wins). Pure.
 */
export function codeownersCovers(text: string | null): boolean {
  if (text === null) return false;
  let covered = false;
  for (const raw of text.split('\n')) {
    const line = raw
      .replace(/\r$/, '')
      .replace(/(^|\s)#.*$/, '')
      .trim();
    if (line === '') continue;
    const [pattern = '', ...rest] = line.split(/\s+/);
    const owners = rest.filter((o) => OWNER_RE.test(o));
    if (CATCH_ALL.includes(pattern)) covered = owners.length > 0;
    else if (owners.length === 0) covered = false;
  }
  return covered;
}

/**
 * v0.8 3.7: does the repo run a licence check of its own? True on any matching workflow or required
 * check; false only when the workflows were read and the forge named its required checks. Pure.
 */
export function licenceCheckFound(
  workflows: readonly WorkflowFile[] | null,
  requiredChecks: readonly string[] | null,
): boolean | null {
  const inWorkflows = (workflows ?? []).some(
    (w) => LICENCE_CHECK_RE.test(w.path) || (w.text !== null && LICENCE_CHECK_RE.test(w.text)),
  );
  if (inWorkflows || (requiredChecks ?? []).some((c) => LICENCE_CHECK_RE.test(c))) return true;
  if (workflows === null || requiredChecks === null || workflows.some((w) => w.text === null)) return null;
  return false;
}

/** Level 4's fact from the default branch's required checks; null when the forge does not say. */
export function contractCheckRequired(requiredChecks: readonly string[] | null): boolean | null {
  if (requiredChecks === null) return null;
  return requiredChecks.some((c) => CONTRACT_CHECK_RE.test(c));
}

/**
 * Decision 75: the repo's review mark as onboarding records it: `optional` when the default
 * branch's rules read and require no approval or no code owner's review (the client relaxed them),
 * else `required` (unreadable included: the default, fail closed). The person who merges the
 * control pull request confirms it.
 */
export async function readReviewsMark(
  forge: Pick<Forge, 'defaultBranch' | 'branchRules'>,
  repo: Repo,
): Promise<AppReviews> {
  try {
    const branch = await forge.defaultBranch(repo);
    const rules = await forge.branchRules(repo, branch.name);
    return rules.approvals >= 1 && rules.codeOwnerReview === true ? 'required' : 'optional';
  } catch {
    return 'required';
  }
}

export interface RepoFactsDeps {
  forge: Forge;
  /** The owner the CI credential check holds the installation and `CODEOWNERS` to (v0.1 §11). */
  owner: { login: string; id: number };
  /** v0.8 (correctness review 1): the linked account (`account.ts`); absent, the owner's own. */
  account?: { login: string; id: number | null };
  /** Decision 75: the mark the CI credential check reads (absent: `required`). */
  reviews?: AppReviews;
  /** Draft decision 94: the repo's declared self-hosted runner labels (absent: none). */
  ciRunners?: readonly string[];
}

/**
 * Reads `RepoFacts` for `repo`: workflows and `CODEOWNERS` from the mirror at `commit` (plumbing
 * only), the required checks and the CI credential check from the forge. Never throws: a failed
 * read is a failed check (`null`).
 */
export async function readRepoFacts(deps: RepoFactsDeps, repo: Repo, commit: string): Promise<RepoFacts> {
  let required: string[] | null = null;
  try {
    const branch = await deps.forge.defaultBranch(repo);
    required = (await deps.forge.branchRules(repo, branch.name)).requiredChecks;
  } catch {
    required = null;
  }
  let ciCredentialCheck: boolean | null = null;
  try {
    const run = await runCiCheck({
      forge: deps.forge,
      repo,
      owner: deps.owner,
      ...(deps.account ? { account: deps.account } : {}),
      ...(deps.reviews ? { reviews: deps.reviews } : {}),
      ...(deps.ciRunners && deps.ciRunners.length > 0 ? { ciRunners: deps.ciRunners } : {}),
    });
    ciCredentialCheck = run.head !== null && run.failures.length === 0;
  } catch {
    ciCredentialCheck = null;
  }
  let files: { workflows: WorkflowFile[]; codeowners: string | null } | null = null;
  try {
    const { gitDir } = await deps.forge.mirror(repo);
    files = await readFactFiles(gitDir, commit);
  } catch {
    files = null;
  }
  return {
    ciOnEveryPr: files === null ? null : ciOnEveryPr(files.workflows),
    codeowners: files === null ? null : codeownersCovers(files.codeowners),
    ciCredentialCheck,
    requiredContractCheck: contractCheckRequired(required),
    licenceCheck: licenceCheckFound(files === null ? null : files.workflows, required),
  };
}

/** The workflow files and the `CODEOWNERS` GitHub uses, read as blobs (no attributes, no filters). */
async function readFactFiles(
  gitDir: string,
  commit: string,
): Promise<{ workflows: WorkflowFile[]; codeowners: string | null }> {
  const entries = await lsTree(gitDir, commit);
  const reader = new BlobReader(gitDir);
  try {
    const read = async (id: string): Promise<string | null> => {
      const b = await reader.read(id);
      return b.length > FACT_FILE_MAX_BYTES ? null : b.toString('utf8');
    };
    const workflows: WorkflowFile[] = [];
    const owners = new Map<string, string>();
    for (const e of entries) {
      if (e.path === null || e.mode === MODE_GITLINK || e.mode === MODE_LINK) continue;
      if (WORKFLOW_RE.test(e.path)) workflows.push({ path: e.path, text: await read(e.id) });
      else if ((CODEOWNERS_PATHS as readonly string[]).includes(e.path)) owners.set(e.path, e.id);
    }
    let codeowners: string | null = null;
    for (const p of CODEOWNERS_PATHS) {
      const id = owners.get(p);
      if (id !== undefined) {
        codeowners = await read(id);
        break;
      }
    }
    return { workflows, codeowners };
  } finally {
    reader.close();
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
