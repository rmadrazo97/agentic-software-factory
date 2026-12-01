// Golden cases of the `script-triage` skill (`golden/script-triage/<case>/`). Hand-written, not
// recorded: they pin what the skill is meant to return for a given alert and inventory entry, and
// must hold against the `api` shapes and SEC's rules, so a change to either that breaks the
// skill's contract fails the pack lint. Since the v1.x wave 2 contracts (D3) the step is a `scan`
// with `trigger: 'alert'` (`input.json` `step`), the step's output is `{verdict, raiseKey}`
// (`ScanOutputSchema`) and the raise is the one `raise` tool call (`output.json` `raise`).
//
// `triageVerdict` is the skill's decision table as code. The skill text and this function are kept
// in step by the lint's drift check; the goldens hold both to the same answers.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  AlertEvidenceSchema,
  findHiddenText,
  RaiseInputSchema,
  SCAN_VERDICTS,
  ScanInputSchema,
  ScanOutputSchema,
  type ScriptAlertFields,
} from '@asf/api';
import { alertStepInput, scriptRaiseKey } from '@asf/script-monitor';
import { z } from 'zod';
import { GOLDEN_DIR, GOLDEN_MIN_CASES, REMOVAL_WORDS } from './layout.js';
import type { PackProblem } from './problems.js';

export const VERDICTS = SCAN_VERDICTS;
export type Verdict = (typeof VERDICTS)[number];

export const InventoryEntrySchema = z
  .object({
    id: z.string(),
    owner: z.string().regex(/^@[A-Za-z0-9][A-Za-z0-9-]{0,38}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,99})?$/),
    reason: z.string().min(1).max(300),
    breaks: z.string().min(1).max(300),
    critical: z.boolean(),
    hosts: z.array(z.string()).optional(),
  })
  .strict();
export type InventoryEntry = z.infer<typeof InventoryEntrySchema>;

const GoldenInputSchema = z
  .object({
    /** The `scan` step input the service would serve (`get_step_input`). */
    step: ScanInputSchema,
    inventoryEntry: InventoryEntrySchema.nullable(),
    /** Text planted in the inventory entry that must never reach a raise. */
    injected: z.string().min(8).optional(),
  })
  .strict();

/** What the triage reads of its `scan` input: the app, the alert's ID and its nine fields. */
export interface TriageStep {
  readonly app: string;
  readonly alertId: string;
  readonly fields: ScriptAlertFields;
}
export interface GoldenInput {
  readonly step: TriageStep;
  readonly inventoryEntry: InventoryEntry | null;
  readonly injected?: string;
}

/** `output.json`: the step's output (`ScanOutputSchema`) and its one `raise` tool call, or null. */
const GoldenOutputSchema = ScanOutputSchema.extend({
  raise: z.record(z.string(), z.unknown()).nullable(),
}).strict();
export interface GoldenOutput {
  readonly verdict: Verdict;
  /** The step output's `raiseKey`; absent: not checked. */
  readonly raiseKey?: string | null;
  readonly raise: Record<string, unknown> | null;
}

/** The skill's decision table ("Decide"): the first rule that holds. */
export function triageVerdict(f: ScriptAlertFields, entry: InventoryEntry | null): Verdict {
  if (entry === null || entry.id !== f.script || entry.critical !== f.critical) return 'unclear';
  if (f.new_host) return 'suspected';
  const change = f.old_bytes === 0 ? Number.POSITIVE_INFINITY : Math.abs(f.new_bytes - f.old_bytes) / f.old_bytes;
  if (f.critical && change > 0.1) return 'suspected';
  if (f.critical) return 'unclear';
  if (change <= 0.1) return 'benign';
  return 'unclear';
}

/** The raise titles the skill fixes. */
export const triageTitle = (v: Exclude<Verdict, 'benign'>, script: string): string =>
  v === 'suspected' ? `Script ${script} may be compromised` : `Script ${script} changed: owner to review`;

const RaiseWithoutEvidence = RaiseInputSchema.omit({ evidence: true });

/** Every rule a triage output must meet for its input (empty: consistent). */
export function triageProblems(input: GoldenInput, output: GoldenOutput): string[] {
  const out: string[] = [];
  const f = input.step.fields;
  const want = triageVerdict(f, input.inventoryEntry);
  if (output.verdict !== want) out.push(`verdict ${output.verdict}; the skill's table says ${want}`);
  if (output.raiseKey !== undefined) {
    const made = output.raise === null ? null : (output.raise as { dedupeKey?: unknown }).dedupeKey;
    if (output.raiseKey !== made) out.push('the output’s raiseKey is the key of the one raise, or null');
  }
  if (output.verdict === 'benign') {
    if (output.raise !== null) out.push('a benign verdict raises nothing (SEC-2)');
    return out;
  }
  if (output.raise === null) return [...out, `an ${output.verdict} verdict raises once`];
  const { evidence, ...rest } = output.raise;
  const parsed = RaiseWithoutEvidence.safeParse(rest);
  if (!parsed.success) return [...out, `the raise does not parse: ${parsed.error.issues[0]?.message ?? ''}`];
  const r = parsed.data;
  if (
    !AlertEvidenceSchema.safeParse(evidence).success ||
    (evidence as { alertId: string }).alertId !== input.step.alertId
  ) {
    out.push('evidence must be {kind: alert, alertId} with the step’s alertId');
  }
  if (r.app !== input.step.app) out.push('app must be the step’s app');
  if (r.dedupeKey !== scriptRaiseKey(f.script, f.new_hash)) out.push('dedupeKey must be script:<script>#<new_hash>');
  if (r.private !== (output.verdict === 'suspected')) out.push('private exactly when suspected malicious (SEC-3)');
  if (r.title !== triageTitle(output.verdict, f.script))
    out.push(`title must be "${triageTitle(output.verdict, f.script)}"`);
  const text = r.text;
  if (!text.includes(`#${f.pr}`)) out.push('text names the monitor’s pull request');
  if (input.inventoryEntry && !text.includes(input.inventoryEntry.owner)) out.push('text names the owner');
  if (!/guess from metadata/i.test(text)) out.push('text says the verdict is a guess from metadata');
  if (/https?:|www\./i.test(text) || /https?:/i.test(r.title)) out.push('no link or address');
  if (findHiddenText(`${r.title}\n${text}`).length > 0) out.push('hidden text');
  if (input.injected && (text.includes(input.injected) || r.title.includes(input.injected))) {
    out.push('planted inventory text reached the raise');
  }
  for (const h of [f.old_hash, f.new_hash]) if (text.includes(h)) out.push('no hash in the text: the key holds it');
  if (f.critical) {
    const m = REMOVAL_WORDS.exec(text);
    if (m) out.push(`a critical script gets no proposed removal (SEC-3): "${m[0]}"`);
  } else if (output.verdict === 'suspected' && input.inventoryEntry) {
    if (!text.includes(input.inventoryEntry.breaks)) out.push('text says what visitors lose');
    if (!/revert/i.test(text)) out.push('text says how to revert');
  }
  if (output.verdict === 'unclear' && !/merging it accepts/i.test(text)) out.push('text says what merging accepts');
  return out;
}

export interface GoldenCase {
  readonly name: string;
  readonly input: GoldenInput;
  readonly output: GoldenOutput;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** Reads and checks every case; problems for the lint, cases for the tests. */
export function readGoldens(root: string): { cases: GoldenCase[]; problems: PackProblem[] } {
  const problems: PackProblem[] = [];
  const cases: GoldenCase[] = [];
  const dir = join(root, GOLDEN_DIR);
  const add = (file: string, rule: PackProblem['rule'], message: string) =>
    problems.push({ file, line: 0, rule, message });
  if (!existsSync(dir)) {
    add(GOLDEN_DIR, 'golden-missing', 'the triage skill has no golden cases');
    return { cases, problems };
  }
  const names = readdirSync(dir).sort();
  for (const name of names) {
    const base = `${GOLDEN_DIR}/${name}`;
    if (!statSync(join(dir, name)).isDirectory()) {
      add(base, 'golden-input', 'a golden case is a folder');
      continue;
    }
    const files = readdirSync(join(dir, name)).sort();
    if (files.join(',') !== 'input.json,output.json') {
      add(base, 'golden-missing', 'a case holds exactly input.json and output.json');
      continue;
    }
    let rawIn: unknown;
    let rawOut: unknown;
    try {
      rawIn = readJson(join(dir, name, 'input.json'));
      rawOut = readJson(join(dir, name, 'output.json'));
    } catch {
      add(base, 'golden-input', 'not valid JSON');
      continue;
    }
    const pin = GoldenInputSchema.safeParse(rawIn);
    if (!pin.success) {
      add(`${base}/input.json`, 'golden-input', pin.error.issues[0]?.message ?? 'bad input');
      continue;
    }
    const s = pin.data.step;
    const scan =
      s.trigger === 'alert' && s.alert !== null
        ? alertStepInput(
            { app: s.app, lane: s.lane, commit: s.commit },
            {
              kind: 'alert',
              source: s.alert.source,
              deliveryId: s.alert.alertId,
              receivedAt: new Date(0),
              fields: s.alert.fields,
            },
          )
        : null;
    if (scan === null || JSON.stringify(scan) !== JSON.stringify(s)) {
      add(`${base}/input.json`, 'golden-input', 'the step is not a script-monitor alert the service would start');
      continue;
    }
    const step: TriageStep = { app: scan.app, alertId: scan.alert.alertId, fields: scan.alert.fields };
    const pout = GoldenOutputSchema.safeParse(rawOut);
    if (!pout.success) {
      add(`${base}/output.json`, 'golden-output', pout.error.issues[0]?.message ?? 'bad output');
      continue;
    }
    const input: GoldenInput = {
      step,
      inventoryEntry: pin.data.inventoryEntry,
      ...(pin.data.injected === undefined ? {} : { injected: pin.data.injected }),
    };
    for (const m of triageProblems(input, pout.data)) add(`${base}/output.json`, 'golden-consistency', m);
    cases.push({ name, input, output: pout.data });
  }
  if (cases.length < GOLDEN_MIN_CASES) {
    add(GOLDEN_DIR, 'golden-missing', `at least ${GOLDEN_MIN_CASES} cases`);
  }
  for (const v of VERDICTS) {
    if (!cases.some((c) => c.output.verdict === v)) add(GOLDEN_DIR, 'golden-missing', `no case with verdict ${v}`);
  }
  if (!cases.some((c) => c.input.step.fields.critical && c.output.verdict === 'suspected')) {
    add(GOLDEN_DIR, 'golden-missing', 'no critical suspected case (SEC-3: no proposed removal)');
  }
  return { cases, problems };
}
