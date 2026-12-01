// An `sre` event item from fixed fields only (plan-v0.8 3.6; decision 50; inv-81). `release`'s
// `evaluateSreEvents` turns the forge's raw reads into `SreWakeup`s (enums, numbers, SHAs, GHSA/CVE
// IDs, our own manifest names); this file maps a wake-up to the tracker's `EventFields` and to the
// service-built brief. Both are re-validated here and built from the parsed wake-up only, so a check
// name, branch, pull request title or advisory text never reaches the item or a brief. v0.8 agentic
// defence: a watch finding's package and version travel shape-checked and quoted as data, in the
// brief only (plan-v0.8-security §5: "package names now travel shape-checked and quoted as data").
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
      // v0.8 agentic defence (inv-87): a `MAL-` item is private, so its tracker item names the kind
      // and severity only (no report ID, no package). The tracker field holds a GHSA ID only, and a
      // severity the tracker knows. `EventFields.package`/`version` exist (request VS-4 §2) but the
      // watch's items do not fill them: inv-87 keeps a package name out of the tracker (the
      // service-built brief quotes it as data).
      if (w.malicious === true) return { kind: w.kind, severity: 'critical' };
      return {
        kind: w.kind,
        advisory: w.ghsaId ?? undefined,
        alertNumber: w.alertNumber ?? undefined,
        severity: w.severity === 'unknown' ? undefined : w.severity,
      };
  }
}

/** Fixed acceptance lines per kind (service text; no event field but the kind and the watch's flags). */
function acceptanceOf(w: SreWakeup): string[] {
  switch (w.kind) {
    case 'ci-failure':
      return [
        'The named check passes on a factory branch from the named commit.',
        'No test is skipped, deleted or weakened to make it pass.',
      ];
    case 'dependency-update':
      return [
        'The dependency update passes every required check on a factory branch.',
        'Only dependency files and the code the update needs change.',
      ];
    case 'security-update':
      if (w.malicious === true) {
        return [
          'The reported package is removed, or pinned to a version published before the report.',
          'The reported version is installed nowhere, and the lockfile no longer resolves it.',
          'Every required check passes on a factory branch.',
        ];
      }
      if (w.source === 'osv') {
        return w.fixed
          ? [
              'The affected dependency resolves to exactly the named fixed version in the lockfile.',
              'Every required check passes on a factory branch.',
            ]
          : [
              'A mitigation is proposed on a factory branch, or the run stops; no unreviewed version is installed.',
              'Every required check passes on a factory branch.',
            ];
      }
      return [
        'The affected dependency is updated to a version the advisory lists as fixed.',
        'Every required check passes on a factory branch.',
      ];
  }
}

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
    acceptance: acceptanceOf(w),
    questions: [],
  });
}
