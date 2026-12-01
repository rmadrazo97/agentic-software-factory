// The onboard step's report as the service may use it (plan-v0.3 §3.4 step 4, invariant 26):
// validated against the fixed schema, its free text (`command`, `gaps`) masked to single lines and
// refused when it carries hidden text; v0.8's `smoke` (one of three fixed words) is kept. Pure.
import {
  findHiddenText,
  isUnsafeForTerminal,
  maskLine,
  type OnboardReport,
  OnboardReportSchema,
  STEP_LIMITS,
} from '@asf/api';

export type ReportCheck =
  | { ok: true; report: OnboardReport }
  | { ok: false; check: 'invalid-report' | 'secret-finding' | 'hidden-text' };

/**
 * Validates, refuses a secret finding (any finding opens no pull request: onboarding §3), masks
 * the free-text fields and scans them before and after masking. The returned report is the only
 * one the control-repo pull request is rendered from.
 */
export function checkReport(raw: unknown): ReportCheck {
  const parsed = OnboardReportSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, check: 'invalid-report' };
  const r = parsed.data;
  if (r.secretFindings > 0) return { ok: false, check: 'secret-finding' };
  const masked: OnboardReport = {
    level: r.level,
    commands: r.commands.map((c) => ({ kind: c.kind, command: line(c.command, STEP_LIMITS.onboardCommand) })),
    baseline: { ...r.baseline },
    secretFindings: r.secretFindings,
    gaps: r.gaps.map((g) => line(g, STEP_LIMITS.onboardGap)),
    agentsMd: [...r.agentsMd],
    // v0.8: the baseline's smoke boot (a fixed word), kept so a stored report renders the same level.
    ...(r.smoke === undefined ? {} : { smoke: r.smoke }),
  };
  const again = OnboardReportSchema.safeParse(masked);
  if (!again.success) return { ok: false, check: 'invalid-report' };
  if ([...freeText(r), ...freeText(again.data)].some(hasHiddenText)) return { ok: false, check: 'hidden-text' };
  return { ok: true, report: again.data };
}

/** Every string an agent chose (paths included: they are rendered too). */
function freeText(r: OnboardReport): string[] {
  return [...r.commands.map((c) => c.command), ...r.gaps, ...r.agentsMd];
}

export function hasHiddenText(s: string): boolean {
  if (findHiddenText(s).length > 0) return true;
  for (const ch of s) if (isUnsafeForTerminal(ch.codePointAt(0) ?? 0)) return true;
  return false;
}

/** The one mask, one line, capped in UTF-16 units (the schema's count). Never empty. */
function line(text: string, max: number): string {
  let out = maskLine(text, max);
  while (out.length > max) out = `${[...out].slice(0, -2).join('')}…`;
  return out.length > 0 ? out : '-';
}
