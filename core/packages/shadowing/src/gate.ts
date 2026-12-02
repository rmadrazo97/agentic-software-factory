// The off switch and K6's consents (plan v1.x, SHD "Manual (K6)"; design, "If the works council
// or the DPO says no").
//
// Plan v1.x §1 is plain that shadowing's switch is a process gate: `validate` ignores the sheet
// and the prep runs on a person's machine. This module makes the local tool hold that gate
// anyway. Shadowing is off unless a sheet block is configured, and every prep entry point needs
// an `OpenGate`, which only `openGate` mints, and only when every check below passes:
//
// - the sheet block parses (strict: unknown fields are refused);
// - the signed purpose-limit term is on it (a client that refuses the term is served with
//   shadowing off);
// - it says whether a works council exists, and where one does, its written agreement, dated no
//   later than the person's consent ("its written agreement first");
// - SMB size: the DPO's written agreement;
// - two people can certify: an owner of `.factory/**` other than the person shadowed (solo: one,
//   flagged on the pull request);
// - the person's own written consent, for this task, for the one allowed purpose, not withdrawn
//   or expired, given by the person who starts the take.
//
// Missing, unknown or malformed means refused. Nothing here reads a file or the network.

import { z } from 'zod';
import { INPUT_KINDS, type InputKind, LEVEL_INPUTS, LEVELS, type Level } from './inputs.js';
import { PROHIBITED_PURPOSES, SHADOWING_PURPOSE } from './purpose.js';
import { type Checked, type Refusal, refusal, schemaRefusals } from './refusal.js';

const text = z.string().trim().min(1).max(500);
const ref = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/, 'an opaque reference (letters, digits, . _ : @ -), not free text');
const isoDate = z.iso.date();

export const SheetBlockSchema = z.strictObject({
  version: z.literal(1),
  /** The client this block belongs to (the controller). */
  client: text,
  size: z.enum(['solo', 'startup', 'smb']),
  /** Fallback level: `media` only with every consent in place and both media spikes passed. */
  level: z.enum(LEVELS),
  /** The signed purpose-limit term (counsel's wording). Absent: shadowing is off for this client. */
  purposeLimitTerm: z.strictObject({ signed: z.literal(true), signedOn: isoDate, documentRef: text }).optional(),
  /** Must be filled either way: an unknown answer is treated as "a council exists, no agreement". */
  worksCouncil: z
    .strictObject({
      exists: z.boolean(),
      agreement: z.strictObject({ writtenOn: isoDate, documentRef: text }).optional(),
    })
    .optional(),
  /** The DPO's written agreement; required for SMB size. */
  dpo: z.strictObject({ agreedOn: isoDate, documentRef: text }).optional(),
  /** Who can view a client recorder's console; required before any recorder export is used. */
  recorderConsole: z
    .strictObject({
      viewers: z.array(ref).min(1),
      retention: text,
      deletedAtMerge: z.literal(true),
      adminCanViewAllTakes: z.boolean(),
    })
    .optional(),
  /** Spikes from plan v1.x SHD. Until both pass, only the session and text paths run (call 7). */
  spikes: z
    .strictObject({ localTranscriber: z.boolean(), frameOcr: z.boolean() })
    .default({ localTranscriber: false, frameOcr: false }),
  /** Owners of `.factory/**` (CODEOWNERS): the second certifier is one of them. */
  factoryOwners: z.array(ref).min(1),
  /** One pull request in the app repo, or two linked ones (check first) with a control repo. */
  layout: z.enum(['single-repo', 'control-repo']).default('single-repo'),
  /** Where the outcome check goes in the client's existing test suite. */
  outcomeCheckDir: z
    .string()
    .regex(/^(?!\.github(\/|$))(?!\.factory(\/|$))[A-Za-z0-9_-][A-Za-z0-9_./-]{0,199}$/, 'a relative folder')
    .refine((p) => !p.split('/').includes('..'), 'no ..')
    .default('test/outcome-checks'),
});
export type SheetBlock = z.infer<typeof SheetBlockSchema>;

export const ConsentRecordSchema = z.strictObject({
  version: z.literal(1),
  /** Opaque reference to the person shadowed; never a display name. */
  subjectRef: ref,
  /** The one named task this consent covers. */
  task: text,
  form: z.literal('written'),
  signedOn: isoDate,
  documentRef: text,
  purpose: z.literal(SHADOWING_PURPOSE),
  /** The inputs the person agreed to provide. */
  inputs: z.array(z.enum(INPUT_KINDS)).min(1),
  expiresOn: isoDate.optional(),
  withdrawnOn: isoDate.optional(),
});
export type ConsentRecord = z.infer<typeof ConsentRecordSchema>;

export interface GateRequest {
  /** The sheet block as configured; `undefined` or `null` means not configured: off. */
  readonly sheet: unknown;
  /** The person's consent record; `undefined` means none. */
  readonly consent: unknown;
  /** Who is starting this take (the local operator). */
  readonly startedBy: string;
  /** The task named on the take's intent line. */
  readonly task: string;
  readonly now: Date;
}

export interface OpenGate {
  readonly sheet: SheetBlock;
  readonly consent: ConsentRecord;
  readonly subjectRef: string;
  readonly allowedInputs: ReadonlySet<InputKind>;
  /** 2, or 1 for a solo founder (the pull request then says "certified by one person"). */
  readonly certifiersRequired: 1 | 2;
}

const minted = new WeakSet<object>();

/** True only for a gate minted by `openGate` (an object literal is not a gate). */
export function isOpenGate(value: unknown): value is OpenGate {
  return typeof value === 'object' && value !== null && minted.has(value);
}

export function normaliseTask(task: string): string {
  return task.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function day(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Checks the sheet and the consent; mints an `OpenGate` only when every check passes. */
export function openGate(req: GateRequest): Checked<OpenGate> {
  if (req.sheet === undefined || req.sheet === null) {
    return { ok: false, refusals: [refusal('off', 'shadowing is off: no sheet block is configured')] };
  }
  const sheetParsed = SheetBlockSchema.safeParse(req.sheet);
  if (!sheetParsed.success) return { ok: false, refusals: schemaRefusals('sheet-invalid', sheetParsed.error.issues) };
  const sheet = sheetParsed.data;
  const today = day(req.now);
  const out: Refusal[] = [];

  if (!sheet.purposeLimitTerm) {
    out.push(refusal('purpose-term-missing', 'the signed purpose-limit term is not on the sheet: shadowing is off'));
  } else if (sheet.purposeLimitTerm.signedOn > today) {
    out.push(refusal('purpose-term-future', 'the purpose-limit term is dated in the future'));
  }

  if (!sheet.worksCouncil) {
    out.push(refusal('works-council-unknown', 'the sheet does not say whether a works council exists'));
  } else if (sheet.worksCouncil.exists && !sheet.worksCouncil.agreement) {
    out.push(refusal('works-council-agreement-missing', "the works council's written agreement is not on the sheet"));
  } else if (sheet.worksCouncil.agreement && sheet.worksCouncil.agreement.writtenOn > today) {
    out.push(refusal('works-council-agreement-future', "the works council's agreement is dated in the future"));
  }

  if (sheet.size === 'smb' && !sheet.dpo) {
    out.push(refusal('dpo-agreement-missing', "the DPO's written agreement is not on the sheet"));
  } else if (sheet.dpo && sheet.dpo.agreedOn > today) {
    out.push(refusal('dpo-agreement-future', "the DPO's agreement is dated in the future"));
  }

  // Consent: checked field by field first so a banned purpose gets its own code.
  let consent: ConsentRecord | undefined;
  if (req.consent === undefined || req.consent === null) {
    out.push(refusal('consent-missing', 'no written consent from the person shadowed'));
  } else {
    const raw = req.consent as Record<string, unknown>;
    if (typeof raw === 'object' && raw.form !== undefined && raw.form !== 'written') {
      out.push(refusal('consent-not-written', 'consent must be written'));
    }
    if (typeof raw === 'object' && raw.purpose !== undefined && raw.purpose !== SHADOWING_PURPOSE) {
      const banned = (PROHIBITED_PURPOSES as readonly string[]).includes(String(raw.purpose));
      out.push(
        refusal(
          'consent-purpose',
          banned
            ? 'the consent names a purpose the purpose limit rules out'
            : `the consent's purpose must be ${SHADOWING_PURPOSE}`,
        ),
      );
    }
    const parsed = ConsentRecordSchema.safeParse(req.consent);
    if (!parsed.success) {
      if (!out.some((r) => r.code.startsWith('consent-'))) {
        out.push(...schemaRefusals('consent-invalid', parsed.error.issues));
      }
    } else {
      consent = parsed.data;
    }
  }

  if (consent) {
    if (consent.subjectRef !== req.startedBy) {
      out.push(refusal('not-started-by-subject', 'the person shadowed starts the take; nobody else can'));
    }
    if (normaliseTask(consent.task) !== normaliseTask(req.task)) {
      out.push(refusal('consent-task-mismatch', 'the consent covers a different task'));
    }
    if (consent.signedOn > today) out.push(refusal('consent-future', 'the consent is dated in the future'));
    if (consent.withdrawnOn !== undefined && consent.withdrawnOn <= today) {
      out.push(refusal('consent-withdrawn', 'the person withdrew consent'));
    }
    if (consent.expiresOn !== undefined && consent.expiresOn < today) {
      out.push(refusal('consent-expired', 'the consent has expired'));
    }
    const agreement = sheet.worksCouncil?.agreement;
    if (sheet.worksCouncil?.exists && agreement && agreement.writtenOn > consent.signedOn) {
      out.push(
        refusal('works-council-after-consent', "the works council's agreement must come before the person's consent"),
      );
    }
    const otherOwners = sheet.factoryOwners.filter((o) => o !== consent?.subjectRef);
    if (sheet.size !== 'solo' && otherOwners.length === 0) {
      out.push(refusal('second-owner-missing', 'no owner of .factory/** other than the person shadowed can certify'));
    }
    if (sheet.size === 'solo' && otherOwners.length === 0 && !sheet.factoryOwners.includes(consent.subjectRef)) {
      out.push(refusal('certifier-missing', 'nobody listed can certify'));
    }
  }

  if (out.length > 0 || !consent) return { ok: false, refusals: out };

  const allowed = new Set<InputKind>();
  for (const kind of consent.inputs) {
    if (!LEVEL_INPUTS[sheet.level as Level].has(kind)) continue;
    if ((kind === 'video' || kind === 'recorder-export') && !(sheet.spikes.localTranscriber && sheet.spikes.frameOcr)) {
      continue;
    }
    if (kind === 'screenshot' && !sheet.spikes.frameOcr) continue;
    allowed.add(kind);
  }
  if (allowed.size === 0) {
    return {
      ok: false,
      refusals: [refusal('no-allowed-inputs', "no input is allowed by both the sheet's level and the consent")],
    };
  }

  const otherOwners = sheet.factoryOwners.filter((o) => o !== consent.subjectRef);
  const gate: OpenGate = Object.freeze({
    sheet,
    consent,
    subjectRef: consent.subjectRef,
    allowedInputs: allowed,
    certifiersRequired: sheet.size === 'solo' && otherOwners.length === 0 ? 1 : 2,
  });
  minted.add(gate);
  return { ok: true, value: gate };
}
