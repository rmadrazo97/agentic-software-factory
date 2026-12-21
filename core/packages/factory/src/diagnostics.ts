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
  // A3 the fixed blueprint (§6.4, WP3)
  'blueprint-differs',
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
  // WP2b review: what fromOfs reads is refused, never dropped or thrown on (rows added to §6.10)
  'guardrail.app-name-duplicate',
  'guardrail.automation-lane',
  // An app's related apps: listed apps, never itself, each once.
  'guardrail.app-related',
  // Sign in with GitHub (§5.5): levels are removed; refused while access.fromGitHub is on.
  'guardrail.levels-removed',
  'required-in-v0.1',
  // WP2b, A3 codes §6.10 already names (the webhook auth table and automation enabled rule, §6.2, §6.6)
  'webhook-auth-unsupported',
  'automation-enabled-unsupported',
  // WP6a, A3 secret bindings and trust anchors (§7.2, §7.3, §10 S23, S25)
  'secret-use-mismatch',
  'secret-host-not-allowed',
  'outside-host-trust',
  'moved-to-code',
  // A3 the vendored packs (§8.4, §8.6, WP4)
  'vendored-file-changed',
  'vendored-pack-invalid',
  // A3 lock v2 and `factory install` (§8.3, §8.4, WP5; the `lock-*` row of §6.10)
  'lock-invalid',
  'lock-stale',
  'lock-pack-pin',
  'lock-pack-not-allowed',
  'lock-ref-not-pinned',
  'lock-pack-manifest',
  'pack-cannot-govern',
  'install-would-overwrite-local',
  'reserved-skill-prefix',
  // WP6b: the service's OFS apply (§7.2, §7.8, §8.1, §11.2).
  'codeowners-changed',
  'host-not-migrated',
  'legacy-format-downgrade',
  'vendored-upstream-mismatch',
  'restart-needed',
  // WP7c, the settings writer (§7.6; rows added to §6.10)
  'edit-outside-declared',
  'edit-unknown-target',
  'edit-no-change',
  'edit-base-invalid',
  // WP7c, onboarding on the writer: the legacy `renderOnboarding` rules, kept verbatim
  'onboard.app-name',
  'onboard.report-invalid',
  'onboard.level-mismatch',
  'onboard.secret-finding',
  'onboard.input-invalid',
  'onboard.hidden-text',
  'onboard.app-exists',
  'onboard.not-one-app',
  'onboard.auto-merge-app',
  // WP7d: the drift checks (§7.7).
  'rulesets-weaker',
  'rulesets-unreadable',
  'app-installation',
  'slots',
  'secrets-bound',
  // WP6c: the whole-tree secret scan (§7.3, S19; `scan.ts`).
  'secret-in-tree',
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

/**
 * The layer of every code (total: a new code must name its layer here). The legacy rules keep the
 * layer they were reported at (S/app-skills.ts, S/subset-table.ts); the §6.10 A3 codes are `resolve`.
 */
const LAYER: Readonly<Record<FactoryCode, FactoryLayer>> = {
  'x-asf-schema': 'schema',
  'foreign-extension': 'subset',
  'unsupported-in-profile': 'subset',
  'unexpected-path': 'resolve',
  'nested-factory-root': 'resolve',
  'case-duplicate': 'resolve',
  'unknown-stage-file': 'resolve',
  'blueprint-differs': 'resolve',
  'network-policy-required': 'resolve',
  'guardrail.ceiling-models': 'guardrails',
  'guardrail.ceiling-max-turns': 'guardrails',
  'guardrail.ceiling-timeout': 'guardrails',
  'guardrail.ceiling-budget': 'guardrails',
  'guardrail.ceiling-max-open-prs': 'guardrails',
  'guardrail.ceiling-isolation': 'guardrails',
  'guardrail.ceiling-egress': 'guardrails',
  'guardrail.ceiling-allow-hosts': 'guardrails',
  'guardrail.app-unknown': 'guardrails',
  'guardrail.policy-path-app-root': 'guardrails',
  'guardrail.app-repo-duplicate': 'guardrails',
  'guardrail.model-unmapped': 'guardrails',
  'guardrail.automerge-agent-reviewed': 'guardrails',
  'onboarding.secret-fixture': 'subset',
  'ci-runners.label': 'subset',
  'policy.decision-doors': 'subset',
  'route-seat-removed': 'subset',
  'unsupported-in-v0.1': 'subset',
  'app-skill.missing': 'resolve',
  'app-skill.form': 'subset',
  'app-skill.size': 'subset',
  'app-skill.pack': 'resolve',
  'app-skill.count': 'subset',
  'skill-loaded': 'guardrails',
  'skill-not-loaded': 'guardrails',
  'model-map.tier-removed': 'guardrails',
  'model-map.tier-changed': 'guardrails',
  'model-map.model-id': 'subset',
  'usd-six-decimals': 'subset',
  'guardrail.model-auth': 'guardrails',
  'guardrail.alert-caps': 'guardrails',
  'guardrail.schedule-cron': 'guardrails',
  'guardrail.schedules-max': 'guardrails',
  'guardrail.live-steps-mode': 'guardrails',
  'guardrail.local-client-work': 'guardrails',
  'guardrail.app-name-duplicate': 'guardrails',
  'guardrail.automation-lane': 'guardrails',
  'guardrail.app-related': 'guardrails',
  'guardrail.levels-removed': 'guardrails',
  'required-in-v0.1': 'subset',
  'webhook-auth-unsupported': 'resolve',
  'automation-enabled-unsupported': 'resolve',
  'secret-use-mismatch': 'resolve',
  'secret-host-not-allowed': 'resolve',
  'outside-host-trust': 'resolve',
  // §6.10 gives `moved-to-code` no layer; a code-side trust anchor is a resolve-time refusal.
  'moved-to-code': 'resolve',
  'vendored-file-changed': 'resolve',
  'vendored-pack-invalid': 'resolve',
  'lock-invalid': 'resolve',
  'lock-stale': 'resolve',
  'lock-pack-pin': 'resolve',
  'lock-pack-not-allowed': 'resolve',
  'lock-ref-not-pinned': 'resolve',
  'lock-pack-manifest': 'resolve',
  'pack-cannot-govern': 'resolve',
  'install-would-overwrite-local': 'resolve',
  'reserved-skill-prefix': 'resolve',
  // §6.10 gives the apply codes no layer; each refuses the commit as a whole, at resolve.
  'codeowners-changed': 'resolve',
  'host-not-migrated': 'resolve',
  'legacy-format-downgrade': 'resolve',
  'vendored-upstream-mismatch': 'resolve',
  'restart-needed': 'resolve',
  // WP7c: a refused proposal opens no pull request; each refuses at resolve, as the legacy render did.
  'edit-outside-declared': 'resolve',
  'edit-unknown-target': 'resolve',
  'edit-no-change': 'resolve',
  'edit-base-invalid': 'resolve',
  'onboard.app-name': 'resolve',
  'onboard.report-invalid': 'resolve',
  'onboard.level-mismatch': 'resolve',
  'onboard.secret-finding': 'resolve',
  'onboard.input-invalid': 'resolve',
  'onboard.hidden-text': 'resolve',
  'onboard.app-exists': 'resolve',
  'onboard.not-one-app': 'resolve',
  'onboard.auto-merge-app': 'resolve',
  'rulesets-weaker': 'resolve',
  'rulesets-unreadable': 'resolve',
  'app-installation': 'resolve',
  slots: 'resolve',
  'secrets-bound': 'resolve',
  'secret-in-tree': 'resolve',
};

export function layerOf(code: FactoryCode): FactoryLayer {
  return LAYER[code];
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
