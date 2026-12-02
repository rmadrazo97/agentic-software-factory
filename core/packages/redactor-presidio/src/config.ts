// Parsing `DeployConfig.redactor` (api `PresidioRedactorConfigSchema`, re-exported by seams). A
// configured but invalid redactor refuses to start and names itself (X-4): the service must not
// fall back to mask-only silently when the owner asked for Presidio.

import {
  type PresidioRedactorConfig,
  PresidioRedactorConfigSchema,
  REDACT_ENTITY_RE,
  type RedactField,
} from '@asf/seams';

export const DEFAULT_TIMEOUT_MS = 5000;
export const DEFAULT_MAX_CHARS = 20_000;
export const DEFAULT_LANGUAGE = 'en';

/** Presidio entity names (api's `REDACT_ENTITY_RE`). */
export const ENTITY_NAME_RE = REDACT_ENTITY_RE;

export class RedactorConfigError extends Error {
  override readonly name = 'RedactorConfigError';
}

/** `DeployConfig.redactor`'s schema, from api (V1x contracts design §5): fields keyed by `REDACT_FIELDS`. */
export { PresidioRedactorConfigSchema };

export interface ResolvedField {
  readonly entities: ReadonlySet<string>;
  readonly entityList: readonly string[];
  readonly language: string;
  readonly scoreThreshold: number | undefined;
}

export interface ResolvedPresidioConfig {
  readonly analyzerUrl: URL;
  readonly anonymizerUrl: URL | undefined;
  readonly timeoutMs: number;
  readonly maxChars: number;
  /** A Map, so no field name can reach `Object.prototype`. */
  readonly fields: ReadonlyMap<RedactField, ResolvedField>;
}

function baseUrl(s: string): URL {
  const u = new URL(s);
  if (!u.pathname.endsWith('/')) u.pathname = `${u.pathname}/`;
  return u;
}

/** Validates and resolves. Throws `RedactorConfigError` naming the redactor and the bad path. */
export function resolvePresidioConfig(input: unknown): ResolvedPresidioConfig {
  const parsed = PresidioRedactorConfigSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first ? first.path.map(String).join('.') || '(root)' : '(root)';
    throw new RedactorConfigError(`redactor presidio: invalid config at ${where}: ${first?.message ?? 'invalid'}`);
  }
  const c: PresidioRedactorConfig = parsed.data;
  const fields = new Map<RedactField, ResolvedField>();
  for (const [name, f] of Object.entries(c.fields) as [RedactField, NonNullable<(typeof c.fields)[RedactField]>][]) {
    fields.set(name, {
      entities: new Set(f.entities),
      entityList: [...f.entities],
      language: f.language ?? DEFAULT_LANGUAGE,
      scoreThreshold: f.scoreThreshold,
    });
  }
  return {
    analyzerUrl: baseUrl(c.url),
    anonymizerUrl: c.anonymizerUrl === undefined ? undefined : baseUrl(c.anonymizerUrl),
    timeoutMs: c.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxChars: c.maxChars ?? DEFAULT_MAX_CHARS,
    fields,
  };
}
