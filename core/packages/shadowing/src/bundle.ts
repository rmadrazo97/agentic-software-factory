// The output bundle (design, "Pipeline" steps 5 and 6, "Output and certification").
//
// The drafting session (the skill's prose) produces a `DraftInput`; this module turns it into a
// bundle: a draft skill named by task, an outcome check, and one pull-request proposal (two,
// check first, with a separate control repo). It is data only. Nothing here opens, approves or
// merges a pull request: every proposal is `draft: true, autoMerge: false` by schema, and the
// certification fields record what two people did on the forge.
//
// Certification: the person shadowed reviews first and may withdraw until merge; a second owner
// of `.factory/**`, not the person shadowed, merges. A solo founder with no second owner certifies
// alone, and the pull request says "certified by one person".

import { findHiddenText, mask, neverAutoMergeClass } from '@asf/api';
import { z } from 'zod';
import { isOpenGate, type OpenGate } from './gate.js';
import {
  OutcomeCheckSchema,
  type RepoState,
  renderOutcomeCheckScript,
  type SelfTestResult,
  selfTestOutcomeCheck,
} from './outcome-check.js';
import { assertNoPersonMeasures } from './purpose.js';
import { type Checked, type Refusal, refusal, schemaRefusals } from './refusal.js';

const line = z.string().trim().min(1).max(300);

export const SOURCE_KINDS = ['tool-call', 'action-log', 'frame', 'transcript', 'document', 'typed'] as const;
export const HANDOFFS = ['person', 'production-credential', 'gui'] as const;

export const DraftStepSchema = z.strictObject({
  text: z.string().trim().min(1).max(1000),
  source: z.strictObject({
    kind: z.enum(SOURCE_KINDS),
    /** A tool-call id, an action-log line, a frame id, a transcript line or a document line. */
    ref: z.string().trim().min(1).max(200),
    /** Required for a step read from frames: the frame's timestamp. */
    atSec: z.number().nonnegative().optional(),
  }),
  handoff: z.enum(HANDOFFS).optional(),
});
export type DraftStep = z.infer<typeof DraftStepSchema>;

const sourced = z.strictObject({ value: line, sourceRef: z.string().trim().min(1).max(200) });

export const DraftInputSchema = z.strictObject({
  /** Lower-case task slug: the skill's folder name. Named by task, never by person. */
  taskSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
  /** SKILL.md body, written by the drafting session in the person's words, placeholders for values. */
  skillBody: z
    .string()
    .min(1)
    .max(64 * 1024),
  steps: z.array(DraftStepSchema).min(1).max(200),
  /** How many drafted steps the person struck as invented. */
  struckSteps: z.number().int().nonnegative(),
  /** Variants, labelled A, B, ... never by name. */
  variants: z
    .array(z.strictObject({ label: z.string().regex(/^[A-Z]$/), summary: line }))
    .max(26)
    .default([]),
  /** The variant the task owner chose, if there were several. */
  chosenVariant: z
    .string()
    .regex(/^[A-Z]$/)
    .optional(),
  /** The three fixed questions of step 4, answered by the person. */
  answers: z.strictObject({
    skipsACheck: z.strictObject({ answer: z.boolean(), note: z.string().max(500).default('') }),
    usesPersonalCredential: z.strictObject({ answer: z.boolean(), note: z.string().max(500).default('') }),
    bypassesReview: z.strictObject({ answer: z.boolean(), note: z.string().max(500).default('') }),
  }),
  /** Every new command, host and recipient the skill introduces, with its source. */
  newCommands: z.array(sourced).default([]),
  newHosts: z.array(sourced).default([]),
  newRecipients: z.array(sourced).default([]),
  /** "Why" questions still open (a request run lists them; the person answers on the PR). */
  openQuestions: z.array(line).default([]),
  outcomeCheck: OutcomeCheckSchema,
  /** End states for the check self-test. */
  selfTest: z.strictObject({
    recorded: z.record(z.string(), z.string()),
    untouched: z.record(z.string(), z.string()),
  }),
  takes: z.number().int().min(1).max(20),
});
export type DraftInput = z.input<typeof DraftInputSchema>;
type DraftParsed = z.infer<typeof DraftInputSchema>;

export interface BundleFile {
  readonly path: string;
  readonly content: string;
}

export interface PullRequestProposal {
  /** 1 first. With a control repo the check's pull request is first. */
  readonly order: number;
  readonly repo: 'app' | 'control';
  readonly title: string;
  readonly body: string;
  readonly files: readonly BundleFile[];
  readonly draft: true;
  readonly autoMerge: false;
  /** Links the other proposal (two-repo layout). */
  readonly linksTo?: number;
}

export interface Certification {
  readonly required: 1 | 2;
  /** The person shadowed (opaque reference). Never shown in a file or pull-request text. */
  readonly subjectRef: string;
  readonly factoryOwners: readonly string[];
  readonly subjectReview: { readonly at: string; readonly verdict: 'approved' | 'withdrawn' } | null;
  readonly merge: { readonly ownerRef: string; readonly at: string } | null;
}

export type CertificationState = 'draft' | 'subject-approved' | 'certified' | 'withdrawn';

export interface DraftBundle {
  readonly kind: 'asf.shadowing.draft';
  readonly version: 1;
  readonly task: string;
  readonly skillPath: string;
  readonly checkPath: string;
  readonly selfTest: SelfTestResult;
  readonly flags: readonly string[];
  readonly reviewItems: readonly string[];
  readonly pullRequests: readonly PullRequestProposal[];
  readonly certification: Certification;
}

export const ONE_PERSON_NOTICE = 'certified by one person';

function fmtAt(sec: number): string {
  const t = Math.floor(sec);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

function sourceLabel(s: DraftStep['source']): string {
  if (s.kind === 'frame') return `from frames, ${s.ref}${s.atSec !== undefined ? ` @ ${fmtAt(s.atSec)}` : ''}`;
  return `${s.kind}: ${s.ref}`;
}

function prBody(d: DraftParsed, task: string, self: SelfTestResult, flags: readonly string[], required: 1 | 2): string {
  const yesNo = (b: boolean) => (b ? 'yes' : 'no');
  const out: string[] = [
    `Draft skill and outcome check for the task: ${task}.`,
    '',
    'Draft: never auto-merged. The person shadowed reviews first and may withdraw until merge;',
    required === 2
      ? 'a second owner of `.factory/**`, not the person shadowed, merges.'
      : `the founder merges alone: ${ONE_PERSON_NOTICE}.`,
    '',
    '## Steps (with sources)',
    ...d.steps.map(
      (s, i) => `${i + 1}. ${s.text} _(${sourceLabel(s.source)})_${s.handoff ? ` **handoff: ${s.handoff}**` : ''}`,
    ),
    '',
    `Struck steps: ${d.struckSteps}.`,
    `Hand-offs: ${d.steps.filter((s) => s.handoff).length}.`,
    `Outcome check self-test: recorded state ${self.recordedPasses ? 'passes' : 'FAILS'}, untouched state ${self.untouchedFails ? 'fails' : 'PASSES'}.`,
    '',
    '## Three questions',
    `- Does this take skip a check? ${yesNo(d.answers.skipsACheck.answer)}${d.answers.skipsACheck.note ? ` (${d.answers.skipsACheck.note})` : ''}`,
    `- Does it use a personal credential? ${yesNo(d.answers.usesPersonalCredential.answer)}${d.answers.usesPersonalCredential.note ? ` (${d.answers.usesPersonalCredential.note})` : ''}`,
    `- Does it bypass review? ${yesNo(d.answers.bypassesReview.answer)}${d.answers.bypassesReview.note ? ` (${d.answers.bypassesReview.note})` : ''}`,
  ];
  if (d.variants.length > 0) {
    out.push('', '## Variants');
    for (const v of d.variants) out.push(`- ${v.label}: ${v.summary}${d.chosenVariant === v.label ? ' (chosen)' : ''}`);
  }
  const listed = (title: string, items: readonly { value: string; sourceRef: string }[]) => {
    out.push('', `## ${title}`);
    if (items.length === 0) out.push('- none');
    for (const it of items) out.push(`- \`${it.value}\` (source: ${it.sourceRef})`);
  };
  listed('New commands', d.newCommands);
  listed('New hosts', d.newHosts);
  listed('New recipients', d.newRecipients);
  if (d.openQuestions.length > 0) {
    out.push('', '## Open questions');
    for (const q of d.openQuestions) out.push(`- ${q}`);
  }
  if (flags.length > 0) out.push('', `Flags: ${flags.join(', ')}.`);
  return mask(out.join('\n'));
}

export interface BuildBundleOptions {
  readonly gate: OpenGate;
  /** The take's task line (from the prepared take). */
  readonly task: string;
  readonly draft: DraftInput;
  /** Flags carried from the prep (e.g. `hidden-text-in-input`). */
  readonly prepFlags?: readonly string[];
  /**
   * Names the person knows appear in the take (people, customers, accounts). A name in the skill
   * path is refused; a name in the body becomes a review item (names are prose, not a guarantee).
   */
  readonly knownNames?: readonly string[];
}

/** Builds the draft bundle, or refuses. Fails closed on hidden text, a failed self-test or a name. */
export function buildDraftBundle(o: BuildBundleOptions): Checked<DraftBundle> {
  if (!isOpenGate(o.gate)) return { ok: false, refusals: [refusal('gate-closed', 'no open gate: shadowing is off')] };
  const parsed = DraftInputSchema.safeParse(o.draft);
  if (!parsed.success) return { ok: false, refusals: schemaRefusals('draft-invalid', parsed.error.issues) };
  const d = parsed.data;
  const { gate } = o;
  const out: Refusal[] = [];

  const skillPath = `.factory/skills/${d.taskSlug}/SKILL.md`;
  const checkPath = `${gate.sheet.outcomeCheckDir}/${d.taskSlug}.sh`;
  if (neverAutoMergeClass(skillPath) === null) {
    out.push(refusal('skill-path-auto-mergeable', 'the skill path must be a never-auto-merge path'));
  }

  const names = [gate.subjectRef, ...(o.knownNames ?? [])].map((n) => n.trim()).filter((n) => n.length >= 2);
  const slugWords = d.taskSlug.split('-');
  for (const n of names) {
    const lower = n.toLowerCase();
    if (d.taskSlug.includes(lower) || slugWords.includes(lower)) {
      out.push(refusal('skill-named-by-person', 'the skill is named by task, never by person'));
    }
  }

  for (const s of d.steps) {
    if (s.source.kind === 'frame' && s.source.atSec === undefined) {
      out.push(refusal('frame-step-uncited', `a step read from frames must cite a timestamp: ${s.source.ref}`));
    }
  }
  const labels = d.variants.map((v) => v.label);
  if (new Set(labels).size !== labels.length) out.push(refusal('variant-label-duplicate', 'variant labels repeat'));
  if (d.chosenVariant !== undefined && !labels.includes(d.chosenVariant)) {
    out.push(refusal('variant-unknown', 'the chosen variant is not listed'));
  }

  const self = selfTestOutcomeCheck(
    d.outcomeCheck,
    d.selfTest.recorded as RepoState,
    d.selfTest.untouched as RepoState,
  );
  if (!self.recordedPasses)
    out.push(refusal('check-fails-recorded', 'the outcome check fails on the recorded end state'));
  if (!self.untouchedFails)
    out.push(refusal('check-passes-untouched', 'the outcome check passes on an untouched state'));

  const skillContent = mask(d.skillBody.endsWith('\n') ? d.skillBody : `${d.skillBody}\n`);
  const checkContent = renderOutcomeCheckScript(d.outcomeCheck, d.taskSlug);
  // The local hidden-text check (SHD-3), until the publish-time check is confirmed for a `session` PR.
  for (const [path, body] of [
    [skillPath, d.skillBody],
    [checkPath, checkContent],
  ] as const) {
    if (findHiddenText(body).length > 0) out.push(refusal('hidden-text', `${path} holds hidden text`));
  }

  if (out.length > 0) return { ok: false, refusals: out };

  const reviewItems: string[] = [];
  for (const n of names) {
    if (skillContent.toLowerCase().includes(n.toLowerCase())) {
      reviewItems.push('a known name appears in the skill body; replace it with a role placeholder');
      break;
    }
  }
  if (d.steps.some((s) => s.source.kind === 'frame')) reviewItems.push('steps read from frames: strike any invented');

  const flags = new Set(o.prepFlags ?? []);
  if (d.takes === 1) flags.add('single-take');
  if (gate.certifiersRequired === 1) flags.add('one-certifier');
  if (d.answers.skipsACheck.answer || d.answers.usesPersonalCredential.answer || d.answers.bypassesReview.answer) {
    flags.add('habit-question-answered-yes');
  }
  const flagList = [...flags].sort();

  const task = mask(o.task);
  const body = prBody(d, task, self, flagList, gate.certifiersRequired);
  const skillFile: BundleFile = { path: skillPath, content: skillContent };
  const checkFile: BundleFile = { path: checkPath, content: checkContent };
  const title = mask(`Shadowing draft: ${d.taskSlug}`);
  const pullRequests: PullRequestProposal[] =
    gate.sheet.layout === 'single-repo'
      ? [{ order: 1, repo: 'app', title, body, files: [checkFile, skillFile], draft: true, autoMerge: false }]
      : [
          {
            order: 1,
            repo: 'app',
            title: mask(`Outcome check: ${d.taskSlug}`),
            body,
            files: [checkFile],
            draft: true,
            autoMerge: false,
            linksTo: 2,
          },
          { order: 2, repo: 'control', title, body, files: [skillFile], draft: true, autoMerge: false, linksTo: 1 },
        ];

  const bundle: DraftBundle = {
    kind: 'asf.shadowing.draft',
    version: 1,
    task,
    skillPath,
    checkPath,
    selfTest: self,
    flags: flagList,
    reviewItems,
    pullRequests,
    certification: {
      required: gate.certifiersRequired,
      subjectRef: gate.subjectRef,
      factoryOwners: [...gate.sheet.factoryOwners],
      subjectReview: null,
      merge: null,
    },
  };
  assertNoPersonMeasures(bundle);
  return { ok: true, value: bundle };
}

export function certificationState(b: DraftBundle): CertificationState {
  const c = b.certification;
  if (c.subjectReview?.verdict === 'withdrawn') return 'withdrawn';
  if (c.merge) return 'certified';
  if (c.subjectReview?.verdict === 'approved') return 'subject-approved';
  return 'draft';
}

/** The person shadowed reviews first; they may withdraw until merge. */
export function recordSubjectReview(
  b: DraftBundle,
  ev: { readonly reviewerRef: string; readonly verdict: 'approved' | 'withdrawn'; readonly at: Date },
): Checked<DraftBundle> {
  const state = certificationState(b);
  if (ev.reviewerRef !== b.certification.subjectRef) {
    return { ok: false, refusals: [refusal('not-the-subject', 'only the person shadowed gives the first review')] };
  }
  if (state === 'certified') return { ok: false, refusals: [refusal('already-merged', 'withdrawal ends at merge')] };
  if (state === 'withdrawn') return { ok: false, refusals: [refusal('withdrawn', 'the person withdrew this draft')] };
  return {
    ok: true,
    value: {
      ...b,
      certification: { ...b.certification, subjectReview: { at: ev.at.toISOString(), verdict: ev.verdict } },
    },
  };
}

/**
 * Records the human merge done on the forge. Refuses one that breaks the two-person rule: before
 * the subject's review, after withdrawal, by the person shadowed (unless solo), or by a non-owner.
 */
export function recordHumanMerge(
  b: DraftBundle,
  ev: { readonly ownerRef: string; readonly at: Date },
): Checked<DraftBundle> {
  const c = b.certification;
  const state = certificationState(b);
  const out: Refusal[] = [];
  if (state === 'withdrawn') out.push(refusal('withdrawn', 'the person withdrew this draft'));
  if (state === 'certified') out.push(refusal('already-merged', 'already merged'));
  if (state === 'draft') out.push(refusal('subject-review-missing', 'the person shadowed reviews first'));
  if (!c.factoryOwners.includes(ev.ownerRef)) out.push(refusal('not-an-owner', 'the merger must own .factory/**'));
  if (c.required === 2 && ev.ownerRef === c.subjectRef) {
    out.push(refusal('same-person', "one person's habits are never certified alone"));
  }
  if (out.length > 0) return { ok: false, refusals: out };
  return {
    ok: true,
    value: { ...b, certification: { ...c, merge: { ownerRef: ev.ownerRef, at: ev.at.toISOString() } } },
  };
}
