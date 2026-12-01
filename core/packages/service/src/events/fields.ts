// An `sre` event item from fixed fields only (plan-v0.8 3.6; decision 50; inv-81). `release`'s
// `evaluateSreEvents` turns the forge's raw reads into `SreWakeup`s (enums, numbers, SHAs, GHSA/CVE
// IDs, our own manifest names); this file maps a wake-up to the tracker's `EventFields` and to the
// service-built brief. Both are re-validated here and built from the parsed wake-up only, so a check
// name, branch, pull request title, package name or advisory text never reaches the item or a brief.
import {
  type DraftBrief,
  DraftBriefSchema,
  type EventFields,
  type SreWakeup,
  SreWakeupSchema,
  STEP_LIMITS,
} from '@asf/api';
import { renderEventBrief } from '@asf/release';

/** The tracker's fixed fields of a wake-up (`CreateItem` kind `event`). Throws on a malformed wake-up. */
export function eventFieldsOf(raw: SreWakeup): EventFields {
  const w = SreWakeupSchema.parse(raw);
  switch (w.kind) {
    case 'ci-failure':
      return { kind: w.kind, commit: w.headSha, checkRunId: w.checkRunId };
    case 'dependency-update':
      return { kind: w.kind, commit: w.headSha, pullRequest: w.prNumber };
    case 'security-update':
      // v0.8 agentic defence: a watch finding may have no GHSA ID or alert number (VS-4 renders the rest).
      return {
        kind: w.kind,
        advisory: w.ghsaId ?? undefined,
        alertNumber: w.alertNumber ?? undefined,
        severity: w.severity,
      };
  }
}

/** Fixed acceptance lines per kind (service text; no event field but the kind). */
const ACCEPTANCE: Record<SreWakeup['kind'], string[]> = {
  'ci-failure': [
    'The named check passes on a factory branch from the named commit.',
    'No test is skipped, deleted or weakened to make it pass.',
  ],
  'dependency-update': [
    'The dependency update passes every required check on a factory branch.',
    'Only dependency files and the code the update needs change.',
  ],
  'security-update': [
    'The affected dependency is updated to a version the advisory lists as fixed.',
    'Every required check passes on a factory branch.',
  ],
};

/**
 * The service-built brief of an event item (3.6: "a service-built row of the same fields; nobody
 * accepts it"): `release`'s fixed templates over the parsed wake-up. Route `direct`. Throws on a
 * malformed wake-up; never repairs one.
 */
export function eventDraftBrief(raw: SreWakeup): DraftBrief {
  const w = SreWakeupSchema.parse(raw);
  const b = renderEventBrief(w);
  const title = b.title.length <= STEP_LIMITS.title ? b.title : `${w.kind} event`;
  return DraftBriefSchema.parse({
    route: 'direct',
    title,
    intent: b.body,
    acceptance: ACCEPTANCE[w.kind],
    questions: [],
  });
}
