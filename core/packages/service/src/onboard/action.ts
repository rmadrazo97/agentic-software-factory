// `onboard {repo, name}` (plan-v0.3 §3.4 step 1). Checks, in order: the caller is the owner, the
// factory is not paused, a valid config is applied, the name and the repo are unused, the App is
// installed on the repo and the repo is the owner's. Then the estimate (counts from the service's
// mirror) is stored as a fixed-template brief: the item waits in `triaged`, route `onboard`, for
// `factory accept` (CLI only, §3.8). Nothing runs and nothing is pushed here. The app's colour and
// related apps, when given, ride on that brief (`onboardApp`): accepting it approves them.
import {
  type ActionInput,
  type ActionOutput,
  type Actor,
  ApiError,
  briefSha256,
  DRAFT_BRIEF_EXPIRY_DAYS,
  type EffectiveConfig,
  ITEM_STATES,
  type ItemState,
  type LogEventData,
  type Repo,
  relatedAppsProblem,
  repoOfOnboardUrl,
  StoreConflictError,
  type StoreQueries,
  TERMINAL_ITEM_STATES,
  TEXT_TTL_DAYS,
  V03_ACTION_ERRORS,
  type V03ActionErrorRule,
} from '@asf/api';
import { ForgeError } from '@asf/seams';
import { inLinkedAccount } from '../account.js';
import type { Caller, RunControl, ServiceContext } from '../context.js';
import { HISTORY_SCAN_LIMITS } from './constants.js';
import { canonicalRepoUrl, countRepo, onboardBrief, onboardLimits } from './estimate.js';
import { type HistoryScan, scanHistory } from './history-secrets.js';
import { repoFixtures } from './secrets.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Days the item's request text (the canonical repo URL) is kept: as a request's text. */
export const ONBOARD_TEXT_DAYS = TEXT_TTL_DAYS;
/** Items that still hold their app name (anything not ended). */
const OPEN_ITEM_STATES: readonly ItemState[] = ITEM_STATES.filter((s) => !TERMINAL_ITEM_STATES.includes(s));

/** What the handler reads and writes: a narrow view of the context, so tests can stub it. */
export interface OnboardActionDeps {
  config: Pick<ServiceContext['config'], 'owner' | 'controlRepo' | 'deploy'>;
  store: Pick<StoreQueries, 'listWorkItems' | 'createOnboardItem' | 'appendLog'>;
  forge: Pick<ServiceContext['forge'], 'installation' | 'defaultBranch' | 'mirror'>;
  factory: Pick<ServiceContext['factory'], 'current'>;
  control: Pick<RunControl, 'paused'>;
  clock: ServiceContext['clock'];
  log: ServiceContext['log'];
}

type RequestCheck = LogEventData<'request.refused'>['check'];

export async function handleOnboard(
  deps: OnboardActionDeps,
  input: ActionInput<'onboard'>,
  caller: Caller,
): Promise<ActionOutput<'onboard'>> {
  const owner = deps.config.owner;
  if (caller.owner.id !== owner.id) {
    throw await refuse(
      deps,
      caller.actor,
      caller.owner.id,
      'not-owner',
      'refused',
      'only the configured owner can onboard',
    );
  }
  if (await deps.control.paused()) {
    throw await refuse(
      deps,
      caller.actor,
      owner.id,
      'paused',
      'refused',
      'the factory is paused; run `factory resume` first',
    );
  }
  const config = deps.factory.current();
  if (!config) {
    throw await refuse(
      deps,
      caller.actor,
      owner.id,
      'config-invalid',
      'refused',
      'no valid .factory configuration is applied',
    );
  }
  // The schema already holds the URL to `https://github.com/<owner>/<name>`; read it once more here.
  const repo = repoOfOnboardUrl(input.repo);
  if (!repo) throw new ApiError('invalid-input', 'the repository must be https://github.com/<owner>/<name>');

  if (nameTaken(config, input.name) || repoTaken(config, deps.config.controlRepo, repo)) {
    throw appExists(deps);
  }
  // The new app's related apps name apps the factory lists, never the new app, each once.
  const related = relatedAppsProblem(input.name, input.related ?? [], new Set(Object.keys(config.apps)));
  if (related) throw new ApiError('invalid-input', `${related.message}. ${related.fix}`, 'app-related');
  const open = await deps.store.listWorkItems({ states: OPEN_ITEM_STATES, app: input.name, limit: 1 });
  if (open.length > 0) throw appExists(deps);
  // m6: an open onboarding of the same repo under another name (two control pull requests).
  if (await repoOnboarding(deps, repo)) throw appExists(deps);

  await checkInstalled(deps, caller.actor, repo);

  let counts: Awaited<ReturnType<typeof countRepo>>;
  let history: HistoryScan;
  try {
    const head = await deps.forge.defaultBranch(repo);
    const { gitDir } = await deps.forge.mirror(repo);
    counts = await countRepo(gitDir, head.sha);
    // v0.8 (onboarding §3): the history secret scan, before any model call. Its result goes into
    // the estimate; accepting the estimate acknowledges its findings (`history-secrets.ts`).
    // Issue 24: findings in the repo's declared fixture paths need no acknowledgement.
    history = await scanHistory(gitDir, head.sha, HISTORY_SCAN_LIMITS, repoFixtures(config, repo)?.fixtures ?? []);
  } catch (err) {
    if (err instanceof ForgeError && err.code === 'not-found') {
      throw new ApiError('refused', 'the repository has no commits to onboard', 'repo-empty');
    }
    deps.log.warn('onboard.estimate_unreadable', { error: err instanceof Error ? err.name : 'unknown' });
    throw new ApiError('unavailable', 'the repository could not be read; nothing was created');
  }

  if (!history.ok) {
    deps.log.warn('onboard.history_unreadable', {});
    throw new ApiError('unavailable', 'the repository history could not be scanned; nothing was created');
  }
  if (history.findings.length > 0 || history.truncated) {
    deps.log.warn('onboard.history_findings', {
      findings: history.findings.reduce((n, f) => n + f.count, 0),
      commits: new Set(history.findings.map((f) => f.commit)).size,
      truncated: history.truncated,
    });
  }
  if (history.fixtures.length > 0) {
    deps.log.info('onboard.history_fixtures', {
      hits: history.fixtures.reduce((n, h) => n + h.count, 0),
      paths: history.fixtures.length,
    });
  }
  const brief = onboardBrief({
    app: input.name,
    repo,
    counts,
    limits: onboardLimits(config),
    history,
    ...(input.display?.color !== undefined || input.related?.length
      ? {
          onboardApp: {
            ...(input.display?.color !== undefined ? { display: { color: input.display.color } } : {}),
            ...(input.related?.length ? { related: [...input.related] } : {}),
          },
        }
      : {}),
  });
  const now = deps.clock.now();
  let created: Awaited<ReturnType<OnboardActionDeps['store']['createOnboardItem']>>;
  try {
    created = await deps.store.createOnboardItem({
      app: input.name,
      repo,
      requesterId: owner.id,
      brief,
      sha256: briefSha256(brief),
      expiresAt: new Date(now.getTime() + DRAFT_BRIEF_EXPIRY_DAYS * DAY_MS),
      actor: caller.actor,
    });
  } catch (err) {
    // Another open onboarding item took the name meanwhile (the store serialises per name).
    if (err instanceof StoreConflictError && err.code === 'unique') throw appExists(deps);
    throw err;
  }
  const { item } = created;
  deps.log.info('onboard.estimated', {
    key: item.key,
    files: counts.files,
    commits: counts.commits,
    door: caller.door,
  });
  return { key: item.key, state: 'triaged' };
}

/** The name is listed in `factory.yaml` or has a Policy entry already. */
function nameTaken(config: EffectiveConfig, name: string): boolean {
  return Object.hasOwn(config.apps, name) || Object.hasOwn(config.policy.apps, name);
}

/** The repo is already an app's, or is the control repo. GitHub names compare case-insensitively. */
function repoTaken(config: EffectiveConfig, control: Repo, repo: Repo): boolean {
  const same = (a: Repo) =>
    a.owner.toLowerCase() === repo.owner.toLowerCase() && a.name.toLowerCase() === repo.name.toLowerCase();
  return same(control) || Object.values(config.apps).some((a) => same(a.repo));
}

/** Open items looked at for an onboarding of the same repo; more than this fails closed. */
const OPEN_ITEMS_MAX = 1000;

/**
 * True when an open `onboard` item names `repo` (its `onboardRepo`, v0.8 inv-70). An onboarding item
 * without one, or too many open items: the repo is treated as taken (fail closed).
 */
async function repoOnboarding(deps: OnboardActionDeps, repo: Repo): Promise<boolean> {
  const items = await deps.store.listWorkItems({ states: OPEN_ITEM_STATES, limit: OPEN_ITEMS_MAX });
  if (items.length >= OPEN_ITEMS_MAX) return true;
  const want = canonicalRepoUrl(repo).toLowerCase();
  for (const item of items) {
    if (item.route !== 'onboard') continue;
    if (!item.onboardRepo || canonicalRepoUrl(item.onboardRepo).toLowerCase() === want) return true;
  }
  return false;
}

/** The App must be installed on the repo (a 404 means it is not) and the repo in the linked account. */
async function checkInstalled(deps: OnboardActionDeps, actor: Actor, repo: Repo): Promise<void> {
  let ownerId: number;
  try {
    ownerId = (await deps.forge.installation(repo)).ownerId;
  } catch (err) {
    if (err instanceof ForgeError && err.code === 'not-found') throw await notInstalled(deps, actor);
    deps.log.warn('onboard.forge_unavailable', { check: 'installation' });
    throw new ApiError('unavailable', 'the forge could not be read; nothing was created');
  }
  if (!inLinkedAccount(deps.config, repo, ownerId)) throw await notInstalled(deps, actor);
}

async function notInstalled(deps: OnboardActionDeps, actor: Actor): Promise<ApiError> {
  return refuse(
    deps,
    actor,
    deps.config.owner.id,
    'repo-not-owned',
    V03_ACTION_ERRORS['repo-not-installed'],
    'the App is not installed on that repository, or it is not the owner’s',
    'repo-not-installed',
  );
}

function appExists(deps: OnboardActionDeps): ApiError {
  deps.log.warn('onboard.refused', { rule: 'app-exists' });
  return v03Error('app-exists', 'that app name or repository is already in use');
}

function v03Error(rule: V03ActionErrorRule, message: string): ApiError {
  return new ApiError(V03_ACTION_ERRORS[rule], message, rule);
}

/** Logs `request.refused` (the onboarding item would have been a request) and returns the error. */
async function refuse(
  deps: OnboardActionDeps,
  actor: Actor,
  requesterId: number | null,
  check: RequestCheck,
  code: ApiError['code'],
  message: string,
  rule: string = check,
): Promise<ApiError> {
  await deps.store.appendLog({
    event: 'request.refused',
    data: { requesterId, check },
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'refused',
    reason: null,
    actor,
  });
  deps.log.warn('onboard.refused', { check, rule });
  return new ApiError(code, message, rule);
}
