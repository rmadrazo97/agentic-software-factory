// v1.x PRS (V1x contracts design D1): the one `Redactor` contract, PRS's shape. In `api` because
// SHD's local tool and the doors import `api` only, and `mask` lives here; `seams` re-exports it and
// holds the contract suite (`seams/src/contract/redactor.ts`). Every implementation keeps three
// promises:
//
// - PRS-1: the built-in mask always runs as well. A success is a fixed point of `mask`.
// - PRS-2: fail closed. When it cannot do its job it says so (`ok: false`) and hands back only the
//   mask-only copy, which is NOT redacted; `redact` never throws and never returns raw text.
// - PRS-3 (code half): no text is logged, thrown or put in a reason. Reasons are fixed codes.
//
// Absent `DeployConfig.redactor` means `maskRedactor`: a default install behaves as v0.8 (X1).
import { z } from 'zod';
import { mask } from './mask.js';

/** Why a redactor could not redact. Fixed codes only: never text from the input or the backend. */
export const REDACT_FAILURES = [
  /** Connection refused, DNS failure, reset before a response. */
  'unreachable',
  /** No complete answer within the configured time. */
  'timeout',
  /** The caller's signal aborted the call. */
  'aborted',
  /** A non-2xx status, a redirect included (redirects are never followed). */
  'http-error',
  /** The body was not the documented shape. */
  'bad-response',
  /** The body exceeded the configured cap. */
  'response-too-large',
  /** The input exceeds the configured length cap; it is not sent. */
  'too-long',
  /** The field has no entry in the redactor's configuration (X4: misconfigured fails closed). */
  'field-not-configured',
  /** The optional Anonymizer returned text other than the Analyzer's spans would give. */
  'anonymizer-mismatch',
  /** Anything else (a bug): still closed, still no text. */
  'internal',
] as const;
export type RedactFailure = (typeof REDACT_FAILURES)[number];

/**
 * The fields a redactor is asked about *(ours: a closed list)*: `request.text` (the `request`
 * action's text, which triage reads), `item.title` / `item.body` (v0.8's tracker intake), and
 * `shadow.text` (SHD's local prep). An unknown field fails at config parse (X4).
 */
export const REDACT_FIELDS = ['request.text', 'item.title', 'item.body', 'shadow.text'] as const;
export type RedactField = (typeof REDACT_FIELDS)[number];
export const RedactFieldSchema = z.enum(REDACT_FIELDS);

export interface RedactRequest {
  /** Which field the text comes from; selects the per-field allow-list. From code, never input. */
  readonly field: RedactField;
  /** The raw, untrusted text. */
  readonly text: string;
}

export type RedactResult =
  | {
      readonly ok: true;
      /** Redacted, then masked: `mask(text) === text`. Safe to hand on and to store. */
      readonly text: string;
      /** Spans redacted by the redactor itself (not by mask), per entity type. Numbers only. */
      readonly found: Readonly<Record<string, number>>;
    }
  | {
      readonly ok: false;
      readonly reason: RedactFailure;
      /** `mask(text)` only. It is NOT redacted: the caller must not hand it on as if it were. */
      readonly masked: string;
    };

/** The seam. `redact` never throws and never returns raw text. */
export interface Redactor {
  /** `mask` for the default, `presidio` for the PRS adapter. `^[a-z0-9-]+$`. */
  readonly name: string;
  redact(req: RedactRequest, signal?: AbortSignal): Promise<RedactResult>;
}

/** The default Redactor: the built-in mask, nothing else. Never fails. */
export const maskRedactor: Redactor = {
  name: 'mask',
  async redact(req) {
    return { ok: true, text: mask(req.text), found: {} };
  },
};

/** What a redactor reports per call (health endpoint, digest): codes and numbers only. */
export interface RedactorEvent {
  readonly redactor: string;
  /** `(unknown)`: a field outside `REDACT_FIELDS` reached the redactor (only through a cast: a bug). */
  readonly field: RedactField | '(unknown)';
  readonly ok: boolean;
  readonly reason?: RedactFailure;
  /** Total spans redacted by the redactor (0 on failure). */
  readonly spans: number;
  readonly ms: number;
}

// ---- `DeployConfig.redactor` (PRS) ----

/** Presidio entity names, e.g. `PERSON`, `EMAIL_ADDRESS`. */
export const REDACT_ENTITY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * v1.x wave 1 fix (security review 6; PRS-3): the redactor sits on the internal network only. Its
 * host is loopback, a private or link-local address, or an internal name: one label (a Compose
 * service, `presidio-analyzer`) or one under `.internal`, `.local`, `.localhost` or `.home.arpa`.
 * A public name or address is refused, whatever the scheme: names and addresses the mask misses
 * would leave the install in clear text.
 */
export function isInternalRedactorHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('[')) {
    const a = h.slice(1, -1);
    return a === '::1' || /^f[cd][0-9a-f]{2}:/.test(a) || /^fe[89ab][0-9a-f]:/.test(a);
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
    );
  }
  if (!/^[a-z0-9.-]+$/.test(h) || h.length === 0) return false;
  if (!h.includes('.')) return true;
  return ['.internal', '.local', '.localhost', '.home.arpa'].some((s) => h.endsWith(s));
}

/** http(s) only; no credentials, query or fragment (nothing that could carry a secret or text); an internal host. */
const RedactorBaseUrlSchema = z.string().refine(
  (s) => {
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      return false;
    }
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      u.username === '' &&
      u.password === '' &&
      u.search === '' &&
      u.hash === '' &&
      isInternalRedactorHost(u.hostname)
    );
  },
  { message: 'must be an http(s) base URL on the internal network, without credentials, query or fragment' },
);

/** One field's allow-list: the entity types the backend is asked to find for this field. */
export const RedactorFieldConfigSchema = z
  .object({
    entities: z
      .array(z.string().regex(REDACT_ENTITY_RE, 'entity names look like PERSON or EMAIL_ADDRESS'))
      .min(1)
      .max(64)
      .refine((a) => new Set(a).size === a.length, { message: 'entities must be unique' }),
    /** Presidio language code; default `en`. */
    language: z
      .string()
      .regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/)
      .optional(),
    /** Sent as `score_threshold`; default Presidio's own. */
    scoreThreshold: z.number().min(0).max(1).optional(),
  })
  .strict();
export type RedactorFieldConfig = z.infer<typeof RedactorFieldConfigSchema>;

/**
 * `DeployConfig.redactor` (PRS; plan §4 `{kind: presidio, url}` plus what the invariants need).
 * `url` is the Analyzer base on the internal network; `anonymizerUrl` an optional cross-check;
 * `fields` the per-field allow-list, at least one entry, keyed by `REDACT_FIELDS` only. Absent:
 * `maskRedactor`. Present and invalid fails start naming `redactor` (X4).
 */
export const PresidioRedactorConfigSchema = z
  .object({
    kind: z.literal('presidio'),
    url: RedactorBaseUrlSchema,
    anonymizerUrl: RedactorBaseUrlSchema.optional(),
    /** Per-call time limit, ms. Default 5000. */
    timeoutMs: z.number().int().min(100).max(60_000).optional(),
    /** Inputs longer than this many code points are not sent and fail closed. Default 20000. */
    maxChars: z.number().int().min(1).max(1_000_000).optional(),
    fields: z
      .partialRecord(RedactFieldSchema, RedactorFieldConfigSchema)
      .refine((r) => Object.keys(r).length > 0, { message: 'name at least one field' }),
  })
  .strict();
export type PresidioRedactorConfig = z.infer<typeof PresidioRedactorConfigSchema>;
/** The redactor kinds `DeployConfig.redactor` takes (one today). */
export type RedactorConfig = PresidioRedactorConfig;
