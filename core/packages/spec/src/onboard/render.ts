// `SpecApi.renderOnboarding` (plan-v0.3 §3.4 step 4, invariant 26): the control-repo pull request
// of an onboarding run, written by the service from validated fields only. The agent writes
// nothing under `.factory/`. Three files:
// - `factory.yaml` with one new `apps.<app>: { repo }` entry (comments and layout kept), plus the
//   accepted estimate's `display` and `related` when it set them;
// - the local policy with `apps.<app>.triggers`: `LEVEL_TRIGGERS[level]` (api), never more: levels 1
//   and 2 `[request]`, (v0.8) levels 3 and 4 `request` and the three event kinds;
// - `onboardingReportPath(app)`: fixed headings and numbers; the report's free text (`command`,
//   `gaps`, `agentsMd` paths) is masked, refused on hidden text and rendered only as code spans.
// Refused (problems) when the result would not validate, or would change anything but adding
// exactly that one app.
// v0.5 (3.4 step 4): the gate gaps the service computed (`serviceGaps`, codes only) are rendered
// as fixed lines beside the step's gaps, never read from the step's report; and the rendered
// policy never puts the new app in `mergeTiers.autoMerge.apps` (onboarding grants no auto-merge
// report scope it did not have).
// v0.8 (plan-v0.8 3.5): `level` is the service's assessed level, 1 to 4; the report's `level` is the
// sandbox's part (1 or 2) and must equal `min(level, 2)`. Level 4 grants no trigger beyond level 3:
// it only makes the app eligible for `mergeTiers.autoMerge.apps`, which a person adds by hand.
// Decision 75: `reviews: optional` (the service found no required review on the new repo) adds
// `reviews: optional` to the app's policy entry and one fixed report line: the person merging the
// pull request records the client's choice. Anything else writes nothing (reviews required).
// Issue 24: `secretScan` (the owner's declared fixtures for the repo, from the applied policy, and
// the hits the service's tree scan counted in them) adds a fixed section: the globs and the reason
// as code spans, the hits as rule names and numbers. The policy file itself is not touched.

import { isDeepStrictEqual } from 'node:util';
import type { OnboardGapCode, OnboardingRender, OnboardLevelV08, OnboardReport, SpecProblem } from '@asf/api';
import {
  APP_COLORS,
  APP_REVIEWS,
  FIXTURE_PATHS_IN_REPORT,
  findHiddenText,
  fixtureGlobProblem,
  LEVEL_1_UNTESTED,
  LEVEL_TRIGGERS,
  mask,
  ONBOARD_GAP_CODES,
  OnboardReportSchema,
  onboardingReportPath,
  RepoSchema,
  WorkItemKeySchema,
} from '@asf/api';
import { isMap, isNode, isScalar, parse, parseDocument } from 'yaml';
import { problem } from '../problems.js';
import { V01_POLICY } from '../subset-table.js';
import { validateFactory } from '../validate.js';

export type OnboardingResult = { ok: true; files: Record<string, string> } | { ok: false; problems: SpecProblem[] };

export const FACTORY_YAML = '.factory/factory.yaml';
export const LOCAL_POLICY_YAML = `.factory/policies/${V01_POLICY}.yaml`;
/** Level → the triggers the control-repo pull request grants (onboarding §1, §4): the api's table. */
export { LEVEL_TRIGGERS };

/** v0.8: the levels the render writes (the service's assessed level). */
const RENDER_LEVELS: readonly number[] = [1, 2, 3, 4] satisfies readonly OnboardLevelV08[];

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is replaced.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

function refuse(rule: string, file: string, message: string, fix: string): OnboardingResult {
  return { ok: false, problems: [problem('resolve', rule, file, null, message, fix)] };
}

class HiddenText extends Error {}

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

function reportMarkdown(i: {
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

/**
 * Adds `spec.apps.<app>: <flow>` to a YAML text. The entry is inserted as text, so every other
 * byte (comments, quoting, flow layout) stays as the person wrote it and the pull request's diff
 * is the new line only. Null when the layout is one this does not handle (then the document is
 * re-serialised). Either way `addsExactlyOneApp` checks the result.
 */
function insertEntry(text: string, app: string, flow: string): string | null {
  const doc = parseDocument(text, { uniqueKeys: true, strict: true });
  const spec = doc.get('spec', true);
  if (!isMap(spec) || spec.flow) return null;
  const apps = spec.get('apps', true);
  const lineEnd = (at: number) => {
    const nl = text.indexOf('\n', at);
    return nl < 0 ? { at: text.length, prefix: '\n' } : { at: nl + 1, prefix: '' };
  };
  const indentOf = (offset: number): string | null => {
    const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
    const indent = text.slice(lineStart, offset);
    return /^ *$/.test(indent) ? indent : null;
  };
  const insert = (at: number, s: string) => `${text.slice(0, at)}${s}${text.slice(at)}`;
  if (apps === undefined) {
    // No apps block: add one after spec's last entry, indented as spec's entries are.
    const first = spec.items[0];
    const last = spec.items.at(-1);
    const keyStart = isScalar(first?.key) ? first.key.range?.[0] : undefined;
    const end = last && isNode(last.value) ? last.value.range?.[1] : undefined;
    const indent = keyStart === undefined ? null : indentOf(keyStart);
    if (indent === null || end === undefined) return null;
    const { at, prefix } = lineEnd(end);
    return insert(at, `${prefix}${indent}apps:\n${indent}  ${app}: ${flow}\n`);
  }
  if (!isMap(apps)) return null;
  const last = apps.items.at(-1);
  if (apps.flow) {
    if (!last) {
      const open = apps.range?.[0];
      return open === undefined || text[open] !== '{' ? null : insert(open + 1, ` ${app}: ${flow} `);
    }
    const end = isNode(last.value) ? last.value.range?.[1] : undefined;
    return end === undefined ? null : insert(end, `, ${app}: ${flow}`);
  }
  const first = apps.items[0];
  const keyStart = isScalar(first?.key) ? first.key.range?.[0] : undefined;
  const end = last && isNode(last.value) ? last.value.range?.[1] : undefined;
  const indent = keyStart === undefined ? null : indentOf(keyStart);
  if (indent === null || end === undefined) return null;
  const { at, prefix } = lineEnd(end);
  return insert(at, `${prefix}${indent}${app}: ${flow}\n`);
}

/** Adds `spec.apps.<app>` (a flow mapping given as text) to a YAML document. */
function addApp(text: string, app: string, flow: string): { text: string; exists: boolean } | null {
  const doc = parseDocument(text, { uniqueKeys: true, strict: true });
  if (doc.errors.length > 0) return null;
  if (doc.hasIn(['spec', 'apps', app])) return { text, exists: true };
  const inserted = insertEntry(text, app, flow);
  if (inserted !== null) return { text: inserted, exists: false };
  doc.setIn(['spec', 'apps', app], parse(flow));
  return { text: doc.toString(), exists: false };
}

/** Before and after are the same documents except `spec.apps.<app>`, which only `after` has. */
function addsExactlyOneApp(before: string, after: string, app: string): boolean {
  const b = parse(before) as { spec?: { apps?: Record<string, unknown> } } | null;
  const a = parse(after) as { spec?: { apps?: Record<string, unknown> } } | null;
  const apps = a?.spec?.apps;
  if (!b || !a || !apps || !Object.hasOwn(apps, app) || Object.hasOwn(b.spec?.apps ?? {}, app)) return false;
  const { [app]: _added, ...rest } = apps;
  const trimmed = { ...a, spec: { ...a.spec } } as { spec: { apps?: Record<string, unknown> } };
  if (b.spec?.apps === undefined && Object.keys(rest).length === 0) delete trimmed.spec.apps;
  else trimmed.spec.apps = rest;
  return isDeepStrictEqual(trimmed, b);
}

/** A model map that maps every runner tier, so the rendered pair can run every layer. */
function stubModels(factoryText: string): string {
  const f = parse(factoryText) as { spec?: { runners?: Record<string, { model?: unknown }> } } | null;
  const tiers = Object.values(f?.spec?.runners ?? {})
    .map((r) => r.model)
    .filter((m): m is string => typeof m === 'string');
  const lines = (tiers.length > 0 ? [...new Set(tiers)] : ['tier/none']).map(
    (t) => `  ${JSON.stringify(t)}: onboarding-check`,
  );
  return `provider: anthropic\nplan: seat\ntiers:\n${lines.join('\n')}\n`;
}

export function renderOnboarding(input: OnboardingRender): OnboardingResult {
  // v0.8 (request ahead-v08-onboard 4): levels 1 to 4; anything else is refused.
  if (!RENDER_LEVELS.includes(input.level)) {
    const file = DNS_LABEL.test(input.app) ? onboardingReportPath(input.app) : FACTORY_YAML;
    return refuse('onboard.level-mismatch', file, "the level differs from the report's", 'Run onboarding again.');
  }
  const i = input;
  const reportFile = DNS_LABEL.test(i.app) ? onboardingReportPath(i.app) : FACTORY_YAML;
  if (!DNS_LABEL.test(i.app)) {
    return refuse('onboard.app-name', FACTORY_YAML, 'the app name is not a DNS label', 'Use a-z, 0-9 and -.');
  }
  const parsed = OnboardReportSchema.safeParse(i.report);
  if (!parsed.success) {
    return refuse(
      'onboard.report-invalid',
      reportFile,
      'the onboarding report fails its schema',
      'Run onboarding again.',
    );
  }
  const report = parsed.data;
  // The report holds the sandbox's part (1 or 2); levels 3 and 4 add the service's own checks.
  if (report.level !== Math.min(i.level, 2)) {
    return refuse('onboard.level-mismatch', reportFile, "the level differs from the report's", 'Run onboarding again.');
  }
  if (report.secretFindings > 0) {
    return refuse(
      'onboard.secret-finding',
      reportFile,
      `the onboarding step reported ${report.secretFindings} secret finding(s); no pull request is opened`,
      'Remove the secrets from the repo and rotate them, then onboard again.',
    );
  }
  if (
    !RepoSchema.safeParse(i.repo).success ||
    !WorkItemKeySchema.safeParse(i.key).success ||
    (i.reviews !== undefined && !(APP_REVIEWS as readonly string[]).includes(i.reviews))
  ) {
    return refuse('onboard.input-invalid', reportFile, 'the repo or item key is malformed', 'Run onboarding again.');
  }
  const repoUrl = `https://github.com/${i.repo.owner}/${i.repo.name}`;
  const gaps = i.serviceGaps;
  if (gaps !== undefined && !gaps.every((c) => (ONBOARD_GAP_CODES as readonly string[]).includes(c))) {
    return refuse('onboard.input-invalid', reportFile, 'a service gap code is unknown', 'Run onboarding again.');
  }
  // Once each, in the codes' order.
  const serviceGaps = gaps === undefined ? null : ONBOARD_GAP_CODES.filter((c) => gaps.includes(c));
  // Issue 24: the declared fixtures as the policy allows them, and hits as rule names and counts.
  const fx = i.secretScan;
  if (
    fx !== undefined &&
    (fx.fixtures.length === 0 ||
      fx.fixtures.some((g) => fixtureGlobProblem(g) !== null) ||
      fx.reason.length === 0 ||
      ![...fx.hits, ...(fx.paths ?? [])].every(
        (h) => /^[a-z][a-z0-9-]{0,63}$/.test(h.rule) && Number.isSafeInteger(h.count) && h.count >= 0,
      ))
  ) {
    return refuse(
      'onboard.input-invalid',
      reportFile,
      'the secret-scan fixtures are malformed',
      'Run onboarding again.',
    );
  }

  const shown = i.onboardApp;
  if (
    shown !== undefined &&
    ((shown.display?.color !== undefined && !(APP_COLORS as readonly string[]).includes(shown.display.color)) ||
      (shown.related ?? []).some((a) => !/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(a)) ||
      new Set(shown.related ?? []).size !== (shown.related ?? []).length)
  ) {
    return refuse(
      'onboard.input-invalid',
      reportFile,
      'the colour or related apps are malformed',
      'Run onboarding again.',
    );
  }

  const decode = (b: Buffer) => {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch {
      return null;
    }
  };
  const factoryBefore = decode(i.factoryYaml);
  const policyBefore = decode(i.localPolicy);
  if (factoryBefore === null || policyBefore === null) {
    return refuse('onboard.base-invalid', FACTORY_YAML, 'the control repo files are not UTF-8', 'Fix them first.');
  }
  // Flow text from validated parts only: a DNS-label name, GitHub owner and repo characters, and
  // the fixed trigger list of the level.
  // The accepted estimate's colour (one of APP_COLORS) and related apps (DNS labels; validate checks
  // they are listed), checked above.
  const color = i.onboardApp?.display?.color;
  const related = i.onboardApp?.related ?? [];
  const extra = `${color !== undefined ? `, display: { color: ${color} }` : ''}${related.length > 0 ? `, related: [${related.join(', ')}]` : ''}`;
  const factory = addApp(factoryBefore, i.app, `{ repo: ${repoUrl}${extra} }`);
  const reviewsOptional = i.reviews === 'optional';
  // Level 1 (no test baseline) marks the app `untested`: auto-accept and auto-merge refuse it.
  const untested = i.level === 1;
  const policy = addApp(
    policyBefore,
    i.app,
    `{ triggers: [${LEVEL_TRIGGERS[i.level].join(', ')}]${reviewsOptional ? ', reviews: optional' : ''}${untested ? ', untested: true' : ''} }`,
  );
  if (!factory || !policy) {
    return refuse('onboard.base-invalid', FACTORY_YAML, 'the control repo files do not parse', 'Fix them first.');
  }
  if (factory.exists || policy.exists) {
    return refuse(
      'onboard.app-exists',
      factory.exists ? FACTORY_YAML : LOCAL_POLICY_YAML,
      `app ${i.app} is already listed`,
      'Choose another name.',
    );
  }
  const factoryAfter = factory.text;
  const policyAfter = policy.text;

  let markdown: string;
  try {
    markdown = reportMarkdown({
      app: i.app,
      repoUrl,
      key: i.key,
      level: i.level,
      report,
      serviceGaps,
      reviewsOptional,
      secretScan: fx ?? null,
    });
  } catch (e) {
    if (!(e instanceof HiddenText)) throw e;
    return refuse(
      'onboard.hidden-text',
      reportFile,
      'the report holds hidden characters',
      'Run onboarding again; hidden text is never published.',
    );
  }
  if (findHiddenText(markdown).length > 0) {
    return refuse('onboard.hidden-text', reportFile, 'the rendered report holds hidden text', 'Run onboarding again.');
  }

  const files = new Map<string, Buffer | null>([
    [FACTORY_YAML, Buffer.from(factoryAfter, 'utf8')],
    [LOCAL_POLICY_YAML, Buffer.from(policyAfter, 'utf8')],
    ['.factory/models.yaml', Buffer.from(stubModels(factoryAfter), 'utf8')],
    // The lock as it stands: onboarding adds no pack, so the existing pins must still resolve.
    ...(i.factoryLock ? [['.factory/factory.lock', i.factoryLock] as [string, Buffer]] : []),
  ]);
  const report2 = validateFactory(files, {
    commit: '0'.repeat(40),
    controlRepo: { owner: 'control', name: 'control' },
  });
  if (report2.problems.length > 0) return { ok: false, problems: report2.problems };
  if (report2.config?.policy.autoMerge?.apps?.includes(i.app)) {
    return refuse(
      'onboard.auto-merge-app',
      LOCAL_POLICY_YAML,
      `the local policy already lists ${i.app} in mergeTiers.autoMerge.apps`,
      'Remove it; onboarding never adds an app to the auto-merge tier.',
    );
  }
  const app = report2.config?.apps[i.app];
  const granted = app?.triggers ?? [];
  if (
    !app ||
    !isDeepStrictEqual(granted, [...LEVEL_TRIGGERS[i.level]]) ||
    (report2.config?.policy.apps[i.app]?.reviews === 'optional') !== reviewsOptional ||
    (report2.config?.policy.apps[i.app]?.untested === true) !== untested ||
    !addsExactlyOneApp(factoryBefore, factoryAfter, i.app) ||
    !addsExactlyOneApp(policyBefore, policyAfter, i.app)
  ) {
    return refuse(
      'onboard.not-one-app',
      FACTORY_YAML,
      'the rendered files would change more than adding one app',
      'Check factory.yaml and the local policy by hand.',
    );
  }
  return {
    ok: true,
    files: { [FACTORY_YAML]: factoryAfter, [LOCAL_POLICY_YAML]: policyAfter, [onboardingReportPath(i.app)]: markdown },
  };
}
