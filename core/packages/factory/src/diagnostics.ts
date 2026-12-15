// Diagnostics of the ASF profile layers (plan-ofs §6.1, §6.10). The shape follows `@asf/ofs`'s
// (`{code, severity, layer, file, line?, path?, message, fix}`). WP2a emits the A1 schema, A2
// profile-table and A3 path-rule codes below and carries no line (it has no YAML AST). WP2b adds the
// A4 guardrail and A5 effective codes, with the line from the parsed document (`OfsDoc.locate`)
// where there is one. Later work packages add theirs in the PR that adds the code.
// Every code matches the served `SpecProblem.rule` pattern (`^[a-z0-9][a-z0-9.-]{0,63}$`).

export type Severity = 'error' | 'warning' | 'notice';

/** A1 → `schema`, A2 → `subset`, A3 → `resolve`, A4 → `guardrails` (the served `SpecProblem.layer` values). */
export type FactoryLayer = 'schema' | 'subset' | 'resolve' | 'guardrails';

export const FACTORY_CODES = [
  // A1 x-asf schemas
  'x-asf-schema',
  // A2 profile table
  'foreign-extension',
  'unsupported-in-profile',
  // A3 layout and path rules (§4.1)
  'unexpected-path',
  'nested-factory-root',
  'case-duplicate',
  'unknown-stage-file',
  // WP2b, A3 (§5.6, §6.10)
  'network-policy-required',
  // WP2b, A4 guardrails: the legacy rule ids, kept verbatim (S/guardrails.ts, S/subset-table.ts)
  'guardrail.ceiling-models',
  'guardrail.ceiling-max-turns',
  'guardrail.ceiling-timeout',
  'guardrail.ceiling-budget',
  'guardrail.ceiling-max-open-prs',
  'guardrail.ceiling-isolation',
  'guardrail.ceiling-egress',
  'guardrail.ceiling-allow-hosts',
  'guardrail.app-unknown',
  'guardrail.policy-path-app-root',
  'guardrail.app-repo-duplicate',
  'guardrail.model-unmapped',
  'guardrail.automerge-agent-reviewed',
  'onboarding.secret-fixture',
  'ci-runners.label',
  'policy.decision-doors',
  'route-seat-removed',
  'unsupported-in-v0.1',
  'app-skill.missing',
  'app-skill.form',
  'app-skill.size',
  'app-skill.pack',
  'app-skill.count',
  'skill-loaded',
  'skill-not-loaded',
  'model-map.tier-removed',
  'model-map.tier-changed',
  'model-map.model-id',
  'usd-six-decimals',
  // WP2b, A4 guardrails new in profile 1 (plan-ofs §6.6, §7.1a, §10 S5, S27; rows added to §6.10)
  'guardrail.model-auth',
  'guardrail.alert-caps',
  'guardrail.schedule-cron',
  'guardrail.schedules-max',
  'guardrail.live-steps-mode',
  'guardrail.local-client-work',
] as const;
export type FactoryCode = (typeof FACTORY_CODES)[number];

export interface FactoryDiagnostic {
  readonly code: FactoryCode;
  readonly severity: Severity;
  readonly layer: FactoryLayer;
  /** The tree path of the file, relative to the root (`factory.yaml`, `workers/x/worker.md`). */
  readonly file: string;
  /** The 1-based line in `file`, when the layer has the parsed document (WP2b on). */
  readonly line?: number;
  /** The leaf inside the document (`networkPolicy.deniedHosts[]`), when there is one. */
  readonly path?: string;
  readonly message: string;
  /** The default fix; may be ''. */
  readonly fix: string;
}

/** The layer of each code that is not `guardrails` (every WP2b code not listed here is A4). */
const LAYER: Readonly<Partial<Record<FactoryCode, FactoryLayer>>> = {
  'x-asf-schema': 'schema',
  'foreign-extension': 'subset',
  'unsupported-in-profile': 'subset',
  'unexpected-path': 'resolve',
  'nested-factory-root': 'resolve',
  'case-duplicate': 'resolve',
  'unknown-stage-file': 'resolve',
  'network-policy-required': 'resolve',
  // As the legacy layers reported them (S/app-skills.ts, S/subset-table.ts).
  'app-skill.missing': 'resolve',
  'app-skill.pack': 'resolve',
  'app-skill.form': 'subset',
  'app-skill.size': 'subset',
  'app-skill.count': 'subset',
  'route-seat-removed': 'subset',
  'unsupported-in-v0.1': 'subset',
  'model-map.model-id': 'subset',
  'usd-six-decimals': 'subset',
  'policy.decision-doors': 'subset',
  'onboarding.secret-fixture': 'subset',
  'ci-runners.label': 'subset',
};

export function layerOf(code: FactoryCode): FactoryLayer {
  return LAYER[code] ?? 'guardrails';
}

export function diag(
  code: FactoryCode,
  file: string,
  message: string,
  fix: string,
  extra: { path?: string; severity?: Severity; line?: number | null; layer?: FactoryLayer } = {},
): FactoryDiagnostic {
  return {
    code,
    severity: extra.severity ?? 'error',
    layer: extra.layer ?? layerOf(code),
    file,
    ...(extra.line === undefined || extra.line === null ? {} : { line: extra.line }),
    ...(extra.path === undefined ? {} : { path: extra.path }),
    message,
    fix,
  };
}

export function hasErrors(ds: readonly FactoryDiagnostic[]): boolean {
  return ds.some((d) => d.severity === 'error');
}
