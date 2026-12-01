// Onboarding step 5's service-written drafts (onboarding §1 and §7; delivery "Record"; plan-v0.8
// 3.5): `HANDOVER.md` with the four exit checks, the `conventions` skill from the history
// aggregates and a `verify-<app>` skill from the validated, masked commands. Fixed service text
// around numbers, validated names, safe paths and masked commands (as code spans): no model
// prose, no person. Drafts: a person certifies them by merging the control-repo pull request.
// Files the control repo already has are never rewritten. Pure.
import type { OnboardReport } from '@asf/api';
import type { Assessment } from './levels.js';
import { CONVENTIONS_SKILL_PATH, HANDOVER_PATH, type HistoryAggregates, verifySkillPath } from './proposed-contract.js';

/** What the conventions section is drawn from: the app and its aggregates (null: step 3 skipped). */
export interface DraftFacts {
  app: string;
  history: HistoryAggregates | null;
}

export const CONVENTIONS_NOTE =
  'Numbers are a "before", never targets (onboarding §2). Computed with git only; reports name areas, never people.';

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** One app's section of the `conventions` skill: numbers and safe paths only. */
export function conventionsSection(f: DraftFacts): string[] {
  const h = f.history;
  if (h === null)
    return [`## ${f.app}`, '', 'History was not analysed (`dataBoundaries.history: none`, or a new codebase).', ''];
  const c = h.conventions;
  const review = h.areas.filter((a) => a.fullReview).map((a) => code(a.area));
  return [
    `## ${f.app}`,
    '',
    `From ${h.window.commits} commits by ${h.contributors} people in the last ${h.window.months} months, at \`${h.head.slice(0, 12)}\`${h.window.truncated ? ' (the oldest were left out)' : ''}.`,
    '',
    `- Change size: median ${c.medianLines} lines in ${c.medianFiles} files; 90% of changes under ${c.p90Lines} lines. Keep changes that small.`,
    `- Commit subjects: ${pct(c.conventionalShare)} follow Conventional Commits.`,
    `- Merge commits: ${pct(c.mergeShare)}. Reverts: ${pct(c.revertShare)}. Hotfixes: ${pct(c.hotfixShare)}.`,
    `- Pace: ${c.commitsPerWeek} commits a week.`,
    ...(h.coupling.length === 0
      ? []
      : [
          '- Files that change together (change both, or say why not):',
          ...h.coupling.slice(0, 5).map((p) => `  - ${code(p.a)} and ${code(p.b)} (${p.together} times)`),
        ]),
    ...(review.length === 0
      ? []
      : [
          `- Areas suggested for \`maxTier: full-review\` (hotspots or many minor contributors): ${review.join(', ')}.`,
        ]),
    `- Not computed from git alone: ${h.notComputed.join(', ')}.`,
    '',
  ];
}

/** Delivery's four exit checks, in its order: name, scope, evidence. */
export const EXIT_CHECKS = [
  ['Client-led change', 'per app', 'the item’s run links'],
  ['Teach-back', 'per app', '"Done, date" and the gap links'],
  ['Client primary', 'factory', 'the window’s digests'],
  [
    'Two owners',
    'factory',
    '`CODEOWNERS` for `.factory/**` names two client people, each of whom led a client-led change',
  ],
] as const;

/** A code span that holds `text` whatever backticks it has (CommonMark: a longer fence, padded). */
export function code(text: string): string {
  const runs = text.match(/`+/g) ?? [];
  const fence = '`'.repeat(Math.max(0, ...runs.map((r) => r.length)) + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** `HANDOVER.md` for a control repo that has none (delivery "Record"). */
export function handoverMd(i: { app: string; key: string }): string {
  const rows = EXIT_CHECKS.map(([check, scope, evidence]) =>
    scope === 'per app'
      ? `| ${check} | \`${i.app}\` | open | ${evidence} |`
      : `| ${check} | all apps | open | ${evidence} |`,
  );
  return [
    '# Handover',
    '',
    `Proposed by the factory when app \`${i.app}\` was onboarded (${i.key}). It is yours: edit it in ordinary pull requests.`,
    'Handover is not a phase. Your people lead changes from the first month; these four checks confirm it.',
    '',
    '## Exit checks',
    '',
    '| Check | Scope | State | Evidence |',
    '|---|---|---|---|',
    ...rows,
    '',
    'Exit with open checks is allowed: they stay listed here, and the exit pull request empties `mergeTiers.autoMerge`.',
    'Add the per-app rows for each app you onboard later.',
    '',
    '## Owners',
    '',
    'The people named for `.factory/**` in `CODEOWNERS`. With none active for 8 weeks, nothing auto-merges.',
    '',
    '## Where things live',
    '',
    '- Nightly dump: the storage named in the deploy config; the key is in your vault.',
    '- Image: the pinned digest in your registry.',
    '',
    '## Next intentions',
    '',
    '- (yours to write)',
    '',
  ].join('\n');
}

/**
 * The `verify-<app>` skill draft (onboarding §1 step 5): how to check a change to this app, from
 * the commands the fixed scripts found (masked, single lines) and the baseline numbers.
 */
export function verifySkillMd(i: { app: string; report: OnboardReport; level: number }): string {
  const cmds = i.report.commands.filter((c) => ['build', 'test', 'lint', 'format'].includes(c.kind));
  const b = i.report.baseline;
  return [
    '---',
    `name: verify-${i.app}`,
    `description: How to check a change to app ${i.app}. Proposed by onboarding from the fixed scripts' output; certified when a person merges it.`,
    '---',
    `# Verify ${i.app}`,
    '',
    `Run these, as the onboarding scripts found them, in this order. A change must add no new failure against the baseline.`,
    '',
    ...(cmds.length === 0
      ? ['- No build, test, lint or format command was found: add them here.']
      : cmds.map((c) => `- ${c.kind}: ${code(c.command)}`)),
    '',
    '## Baseline at onboarding',
    '',
    `- Build: ${b.build ? 'passed' : 'failed'}.`,
    `- Tests failing in all three runs: ${b.failing}. Flaky (quarantined, never deleted): ${b.flaky}.`,
    `- Level proposed: ${i.level}.`,
    '',
  ].join('\n');
}

/** The `conventions` skill draft, for a control repo that has none: one section for this app. */
export function conventionsSkillMd(f: DraftFacts): string {
  return [
    '---',
    'name: conventions',
    'description: The conventions the history of each app shows, from fixed tools over git. Proposed by onboarding; certified when a person merges it.',
    '---',
    '# Conventions',
    '',
    CONVENTIONS_NOTE,
    '',
    ...conventionsSection(f),
  ].join('\n');
}

/**
 * The step-5 files for the control-repo pull request: those the protected head lacks (`HANDOVER.md`,
 * `conventions`) and the app's own `verify-<app>` (new with the app). `present` holds the paths
 * the protected head already has.
 */
export function draftFiles(i: {
  app: string;
  key: string;
  report: OnboardReport;
  assessment: Extract<Assessment, { ok: true }>;
  facts: DraftFacts;
  present: ReadonlySet<string>;
}): Record<string, string> {
  const files: Record<string, string> = {};
  if (!i.present.has(HANDOVER_PATH)) files[HANDOVER_PATH] = handoverMd({ app: i.app, key: i.key });
  if (!i.present.has(CONVENTIONS_SKILL_PATH) && i.facts.history !== null) {
    files[CONVENTIONS_SKILL_PATH] = conventionsSkillMd(i.facts);
  }
  const verify = verifySkillPath(i.app);
  if (!i.present.has(verify)) {
    files[verify] = verifySkillMd({ app: i.app, report: i.report, level: i.assessment.level });
  }
  return files;
}
