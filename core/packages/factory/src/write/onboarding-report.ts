// plan-ofs WP7c (§7.6): the onboarding report of an OFS control-repo pull request, rendered from the
// same validated fields as the legacy `SpecApi.renderOnboarding` (`@asf/spec` `onboard/render.ts`),
// so its bytes are the same (the goldens in `service/src/onboard/control-ofs.test.ts` compare the
// two for levels 1 to 4). Copied, never moved (§17 item 11): the legacy renderer stays as it is
// until WP9 removes it. Only the file's place changes: `x-asf/onboarding/<app>/report.md` (§4.1).
import type { OnboardGapCode, OnboardingRender, OnboardLevelV08, OnboardReport } from '@asf/api';
import { FIXTURE_PATHS_IN_REPORT, findHiddenText, LEVEL_1_UNTESTED, LEVEL_TRIGGERS, mask } from '@asf/api';

export const DNS_LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is replaced.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Thrown by `codeSpan` on hidden text; the caller refuses `onboard.hidden-text`. */
export class HiddenText extends Error {}

/**
 * Untrusted text as one inline code span: masked, control characters (newlines included) made
 * spaces so the span cannot end a paragraph, fenced with more backticks than it holds. Hidden
 * characters are refused rather than rendered.
 */
export function codeSpan(raw: string): string {
  const masked = mask(raw);
  // Scan before and after the mask: the mask must not be what hides a character from the scan.
  if (findHiddenText(raw).length > 0 || findHiddenText(masked).length > 0) {
    throw new HiddenText();
  }
  const text = masked.replace(CONTROL, ' ');
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') || text.startsWith(' ') || text.endsWith(' ') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** The fixed line per service-computed gate gap (no repo or agent text in any of them). */
export const SERVICE_GAP_LINES: Readonly<Record<OnboardGapCode, string>> = {
  'code-health-job-missing':
    "The code-health job is missing: copy the core pack's templates/ci/code-health/ under .github/ and commit it.",
  'code-health-not-required':
    'code-health is not a required status check on the default branch, or the forge does not say: check the branch rules by hand.',
  'diff-coverage-missing':
    "The diff-coverage job is missing: copy the core pack's templates/ci/diff-coverage/ under .github/; until it reports, no change would auto-merge.",
};

function gapLines(r: OnboardReport, serviceGaps: readonly OnboardGapCode[] | null): string[] {
  const agent = r.gaps.length === 0 ? ['None reported.'] : r.gaps.map((g) => `- ${codeSpan(g)}`);
  // A caller before v0.5 passes none: the section is as it was.
  if (serviceGaps === null) return agent;
  return [
    'Checked by the factory service:',
    '',
    ...(serviceGaps.length === 0 ? ['None found.'] : serviceGaps.map((c) => `- ${SERVICE_GAP_LINES[c]}`)),
    '',
    'Reported by the onboarding step:',
    '',
    ...agent,
  ];
}

type RenderSecretScan = NonNullable<OnboardingRender['secretScan']>;

/** Issue 24: the fixtures section (globs and reason as code, hits as rule names and numbers). */
function fixtureLines(f: RenderSecretScan): string[] {
  return [
    '## Secret-scan fixtures',
    '',
    "Declared for this repo in the control repo's policy (`onboarding.secretScan`). Findings in these",
    'paths were counted as fixtures and did not block. Private keys, live payment keys, files secret by',
    'name, `.env*`, a `secrets` folder, `*.pem` and `*.key` always block.',
    '',
    `- Reason: ${codeSpan(f.reason)}`,
    `- Globs: ${f.fixtures.map(codeSpan).join(', ')}`,
    `- Fixture hits in the tree at the run's start commit: ${
      f.hits.length === 0 ? 'none' : f.hits.map((h) => `${h.count} ${h.rule}`).join(', ')
    }`,
    ...pathLines(f.paths ?? []),
    '',
  ];
}

/** Issue 24: `rule path count` per fixture-hit path, the path as code, capped. */
function pathLines(paths: NonNullable<RenderSecretScan['paths']>): string[] {
  if (paths.length === 0) return [];
  const listed = paths.slice(0, FIXTURE_PATHS_IN_REPORT).map((p) => `  - ${p.rule} ${codeSpan(p.path)} ${p.count}`);
  const more = paths.length - listed.length;
  return ['- By path:', ...listed, ...(more > 0 ? [`  - and ${more} more (the pull request body lists more)`] : [])];
}

export function reportMarkdown(i: {
  app: string;
  repoUrl: string;
  key: string;
  level: OnboardLevelV08;
  report: OnboardReport;
  serviceGaps: readonly OnboardGapCode[] | null;
  reviewsOptional: boolean;
  secretScan: RenderSecretScan | null;
}): string {
  const r = i.report;
  const granted = LEVEL_TRIGGERS[i.level];
  const lines = [
    `# Onboarding report: ${i.app}`,
    '',
    `Written by the factory service for ${i.key} from the onboarding step's validated report. Text`,
    'that came from the repo is shown only as code.',
    '',
    `- Repo: ${i.repoUrl}`,
    `- Level: ${i.level} (triggers: ${granted.length === 0 ? 'none' : granted.join(', ')})`,
    // Level 1 takes requests too (LEVEL_TRIGGERS): said plainly, as fixed text.
    ...(i.level === 1 ? [`- ${LEVEL_1_UNTESTED}`] : []),
    // v0.8: level 4's only effect, as fixed text.
    ...(i.level === 4
      ? [
          '- Level 4 adds no trigger: it makes the app eligible for mergeTiers.autoMerge.apps, which only a person adds.',
        ]
      : []),
    // Decision 75: fixed text only.
    ...(i.reviewsOptional
      ? [
          '- Required reviews: off on this repo, so this pull request marks it `reviews: optional` (decision 75). Low-risk auto-merge may then merge here with no approval once it is switched on (never while the app is `untested`). To keep reviews required, delete that line and turn them back on in the repo.',
        ]
      : []),
    `- Secret findings: ${r.secretFindings}`,
    ...(i.secretScan
      ? [`- Secret-scan fixture hits: ${i.secretScan.hits.reduce((n, h) => n + h.count, 0)} (see below)`]
      : []),
    '',
    ...(i.secretScan ? fixtureLines(i.secretScan) : []),
    '## Baseline',
    '',
    `- Build as found: ${r.baseline.build ? 'passed' : 'failed'}`,
    `- Tests failing in all three runs: ${r.baseline.failing}`,
    `- Flaky tests: ${r.baseline.flaky}`,
    '',
    '## Commands',
    '',
    ...(r.commands.length === 0 ? ['None found.'] : r.commands.map((c) => `- ${c.kind}: ${codeSpan(c.command)}`)),
    '',
    '## Gaps',
    '',
    ...gapLines(r, i.serviceGaps),
    '',
    '## AGENTS.md files',
    '',
    ...(r.agentsMd.length === 0 ? ['None.'] : r.agentsMd.map((p) => `- ${codeSpan(p)}`)),
    '',
    "The level is the onboarding step's report of the fixed scripts' output: check it before merging.",
    '',
  ];
  return lines.join('\n');
}
