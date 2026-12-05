// AU-16: the leaf vocabulary of the autopilot (kinds, risk levels and their order, the sensitive
// classes, where an approval is read). No imports, so the policy, the step schemas and the AU-1
// rules can name them without a cycle; `autopilot.ts` re-exports all of it.

/** What kind of change a brief asks for (triage's word, checked by the service's floor). */
export const BRIEF_KINDS = ['maintenance', 'bugfix', 'small-feature', 'feature'] as const;
export type BriefKind = (typeof BRIEF_KINDS)[number];

/** Risk, least first. */
export const RISK_LEVELS = ['low', 'medium', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export function isBriefKind(v: unknown): v is BriefKind {
  return typeof v === 'string' && (BRIEF_KINDS as readonly string[]).includes(v);
}
export function isRiskLevel(v: unknown): v is RiskLevel {
  return typeof v === 'string' && (RISK_LEVELS as readonly string[]).includes(v);
}

/** 0 for low, 2 for high. */
export function riskRank(r: RiskLevel): number {
  return RISK_LEVELS.indexOf(r);
}

/** The higher of two risks. */
export function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return riskRank(a) >= riskRank(b) ? a : b;
}

/** True when `risk` is known and at most `limit` (an unknown risk is never within: fail closed). */
export function riskWithin(risk: RiskLevel | null | undefined, limit: RiskLevel): boolean {
  return risk !== null && risk !== undefined && riskRank(risk) <= riskRank(limit);
}

/**
 * The sensitive classes the service's floor knows. Each raises the effective risk to `high` when a
 * changed path (at review) or the brief's words (at triage and accept) name it. `area` is the
 * policy's own `areas` whose `maxTier` is `full-review`.
 */
export const SENSITIVE_CLASSES = ['auth', 'payments', 'data', 'secrets', 'infra', 'area'] as const;
export type SensitiveClass = (typeof SENSITIVE_CLASSES)[number];

/** Where an approval was read. */
export const APPROVAL_SOURCES = ['pr', 'issue'] as const;
export type ApprovalSource = (typeof APPROVAL_SOURCES)[number];
