// The onboarding estimate (plan-v0.3 §3.4 step 1; onboarding §1 "It first prints an estimate and
// waits"): file and commit counts from the service's own mirror of the new repo, and a brief built
// from a fixed template. Nothing in it is model or repo text: the repo and app names are validated
// by the action's schema, the counts are numbers, the limits come from the applied config.
import {
  AggregatePathSchema,
  type BriefBody,
  BriefBodySchema,
  type BriefOnboardApp,
  type EffectiveConfig,
  fixtureHits,
  maskLine,
  ONBOARD_CONTEXT_SEED,
  type Repo,
  STEP_LIMITS,
} from '@asf/api';
import { git } from '@asf/seams';
import { HISTORY_SCAN_LIMITS } from './constants.js';
import { ackLine, type HistoryScan, needsAck } from './history-secrets.js';

export interface RepoCounts {
  /** The default branch head the counts were taken at. */
  head: string;
  files: number;
  commits: number;
}

/**
 * Counts with plumbing only (no checkout, hooks off: `@asf/seams` `git`): `ls-tree -r` entries at
 * `head` and `rev-list --count head`. Throws when the mirror cannot be read; the caller refuses.
 */
export async function countRepo(gitDir: string, head: string): Promise<RepoCounts> {
  const tree = await git(['ls-tree', '-r', '-z', '--name-only', head], { gitDir });
  const files = tree.stdout.split('\0').filter((p) => p.length > 0).length;
  const commits = Number.parseInt((await git(['rev-list', '--count', head], { gitDir })).stdout.trim(), 10);
  if (!Number.isSafeInteger(commits) || commits < 1) throw new Error('commit count unreadable');
  return { head, files, commits };
}

/** The Runner's limits an onboarding step runs under: the runner's, capped by the Policy ceilings. */
export function onboardLimits(config: EffectiveConfig): { maxTurns: number; timeoutMinutes: number } {
  return {
    maxTurns: Math.min(config.runner.maxTurns, config.policy.ceilings.maxTurns),
    timeoutMinutes: Math.min(config.runner.timeoutMinutes, config.policy.ceilings.timeoutMinutes),
  };
}

/** The canonical URL the item stores as its request text (`OnboardRepoUrlSchema` form). */
export function canonicalRepoUrl(repo: Repo): string {
  return `https://github.com/${repo.owner}/${repo.name}`;
}

/**
 * The fixed-template estimate (route `onboard`). Every string is service text around validated
 * names and numbers; `maskLine` still runs over the names so the brief obeys the one mask.
 */
export function onboardBrief(i: {
  app: string;
  repo: Repo;
  counts: RepoCounts;
  limits: { maxTurns: number; timeoutMinutes: number };
  /**
   * v0.8 (onboarding §3): the service's history secret scan at `counts.head`. Its findings are
   * listed by commit and path, and its fixed acceptance line (with the fingerprint) is what
   * accepting the estimate acknowledges. Absent: a v0.3 brief.
   */
  history?: Extract<HistoryScan, { ok: true }>;
  /** The new app's colour and related apps, written into its entry. Absent: none. */
  onboardApp?: BriefOnboardApp;
}): BriefBody {
  const url = maskLine(canonicalRepoUrl(i.repo), 200);
  const app = maskLine(i.app, 64);
  const seed = ONBOARD_CONTEXT_SEED.join(' and ');
  const body: BriefBody = {
    route: 'onboard',
    title: maskLine(`Onboard ${i.repo.owner}/${i.repo.name} as app ${i.app}`, STEP_LIMITS.title),
    intent: [
      `Onboard ${url} as app ${app}.`,
      `Estimate: ${i.counts.files} files and ${i.counts.commits} commits at ${i.counts.head.slice(0, 12)}.`,
      `One onboard step runs in a checkout of the repo, within the Runner's limits: at most ${i.limits.maxTurns} turns and ${i.limits.timeoutMinutes} minutes.`,
      'It detects the stack, builds and tests as found (tests three times), scans the tree for secrets and proposes level 1 or 2.',
      `The agent may write only AGENTS.md files (at most ${STEP_LIMITS.agentsMdLinesMax} lines in all), and add ${seed} when the repo has none (at most ${STEP_LIMITS.contextSeedLinesMax} lines each).`,
      'The service then opens two pull requests, the control repo first. It merges neither.',
      ...(i.history ? historySentences(i.history) : []),
      ...(i.onboardApp ? [onboardAppSentence(app, i.onboardApp)] : []),
    ].join(' '),
    acceptance: [
      `The control-repo pull request adds only apps.${app}, Policy.apps.${app}.triggers and the onboarding report`,
      `The app pull request changes only AGENTS.md files, at most ${STEP_LIMITS.agentsMdLinesMax} lines in all, and may add ${seed}`,
      'The proposed triggers do not exceed the level: request at levels 1 and 2',
      'A secret finding opens no pull request',
      ...(i.history ? [ackLine(i.history)] : []),
    ],
    questions: [],
    ...(i.onboardApp ? { onboardApp: structuredClone(i.onboardApp) } : {}),
  };
  // The template is fixed; a schema failure here is a bug, never input. Fail loudly.
  return BriefBodySchema.parse(body);
}

/** The estimate's sentence on what the new app's entry also gets: its colour and related apps (validated names). */
function onboardAppSentence(app: string, o: BriefOnboardApp): string {
  const parts = [
    ...(o.display?.color !== undefined ? [`colour ${o.display.color}`] : []),
    ...(o.related?.length ? [`related apps ${o.related.join(', ')} (they share context for planning)`] : []),
  ];
  return `The entry of app ${app} also sets ${parts.join(' and ')}.`;
}

/** A repo path as fixed text may show it: the safe character set, masked and capped; else a placeholder. */
export function safePath(path: string): string {
  return AggregatePathSchema.safeParse(path).success ? maskLine(path, 120) : '(a path with unusual characters)';
}

/** The estimate's sentences on the history scan: counts, then findings by rule, path and commit. */
function historySentences(scan: Extract<HistoryScan, { ok: true }>): string[] {
  // Issue 24: hits in the declared fixture paths, per rule, then the first paths (paths are not
  // secret; values never appear); they need no acknowledgement.
  const hits = scan.fixtures ?? [];
  const listedHits = hits.slice(0, HISTORY_SCAN_LIMITS.listed).map((h) => `${h.rule} ${safePath(h.path)} ${h.count}`);
  const moreHits = hits.length - listedHits.length;
  const fixtures =
    hits.length === 0
      ? []
      : [
          `In the fixture paths the control repo's policy declares for this repo it counted ${fixtureHits(hits)
            .map((h) => `${h.count} ${h.rule}`)
            .join(
              ', ',
            )} (${listedHits.join('; ')}${moreHits > 0 ? `; and ${moreHits} more paths` : ''}); those need no acknowledgement.`,
        ];
  if (!needsAck(scan)) {
    return [
      `The service scanned ${scan.blobs} blobs in ${scan.commits} commits of history for secrets and found none${hits.length > 0 ? ' outside the declared fixtures' : ''}.`,
      ...fixtures,
    ];
  }
  const listed = scan.findings
    .slice(0, HISTORY_SCAN_LIMITS.listed)
    .map((f) => `${f.rule} in ${safePath(f.path)} at ${f.commit.slice(0, 12)}`);
  const more = scan.findings.length - listed.length;
  const cut = scan.truncated ? ' and stopped at its bounds' : '';
  return [
    `The service's history secret scan found ${scan.findings.length} finding(s)${cut}: ${listed.join('; ') || 'none listed'}${more > 0 ? `; and ${more} more` : ''}.`,
    'No pull request opens until they are acknowledged: accepting this estimate does that. Rotate them first.',
    ...fixtures,
  ];
}
