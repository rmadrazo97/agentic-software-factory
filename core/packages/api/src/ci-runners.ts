// Declared CI runners (draft decision 94): the self-hosted runner labels the owner declares for a
// repo, `Policy.ciRunners.<repo URL>` in the control repo (an always-human path). Rule 4 of the CI
// credential check (plan §11) accepts a workflow job on GitHub's hosted runner families, or on a
// label declared here for the repo; any other literal label, a runner group or an expression still
// fails closed. The owner declares that such a runner gives each job a fresh, throwaway VM; the
// factory cannot verify it. Keyed by repo URL because a repo being onboarded is not an app yet.
// Pure.

/** At most this many labels per repo, each at most `label` characters; the reason at most `reason`. */
export const CI_RUNNER_LIMITS = { labels: 10, label: 100, reason: 300 } as const;

/** A declared label's characters: letters, digits, `.`, `_` and `-` (no `${{`, no space). */
export const CI_RUNNER_LABEL_RE = /^[A-Za-z0-9._-]+$/;

/**
 * A GitHub-hosted runner label (literal, any case): `ubuntu-*`, `macos-*` or `windows-*` with a
 * version, `latest` or `slim`, then optional `-arm`, `-arm64`, `-intel`, `-large`, `-xlarge`,
 * `-vs<year>` or `-<n>-cores` suffixes (`ubuntu-24.04-arm`, `macos-15-xlarge`,
 * `windows-2025-vs2026`, `ubuntu-latest-8-cores`). Any other name in those families, and larger
 * runners with organisation-chosen names, are not matched. Matched by name only: a
 * self-hosted runner registered under such a name is not told apart (registering one needs repo
 * or organisation admin).
 */
export const HOSTED_RUNNER_LABEL_RE =
  /^(?:ubuntu|macos|windows)-(?:latest|slim|\d+(?:\.\d+)?)(?:-(?:arm|arm64|intel|large|xlarge|vs\d{4}|\d+-cores))*$/i;

/**
 * Labels every self-hosted runner gets by default (GitHub adds them at registration), so declaring
 * one would accept any self-hosted runner. Refused as a declaration; `self-hosted` in a `runs-on`
 * list still passes beside a declared label.
 */
export const DEFAULT_SELF_HOSTED_LABELS: readonly string[] = [
  'self-hosted',
  'linux',
  'macos',
  'windows',
  'x64',
  'x86',
  'arm',
  'arm64',
];

/** Why `label` cannot be declared, or null when it can. */
export function ciRunnerLabelProblem(label: string): string | null {
  if (!CI_RUNNER_LABEL_RE.test(label) || label.length > CI_RUNNER_LIMITS.label) {
    return 'a label is letters, digits, . _ and - only (no expression)';
  }
  if (DEFAULT_SELF_HOSTED_LABELS.includes(label.toLowerCase())) {
    return 'every self-hosted runner has this label by default, so it would accept any of them';
  }
  if (HOSTED_RUNNER_LABEL_RE.test(label)) return 'a GitHub-hosted label passes without a declaration';
  return null;
}

export interface CiRunnerDeclaration {
  labels: string[];
  reason: string;
}

/**
 * The labels declared for `repo` (GitHub names compare case-insensitively), lower-cased, sorted and
 * deduplicated; empty when none are declared.
 */
export function ciRunnerLabelsFor(
  ciRunners: Readonly<Record<string, CiRunnerDeclaration>> | undefined,
  repo: { owner: string; name: string },
): string[] {
  if (!ciRunners) return [];
  const want = `https://github.com/${repo.owner}/${repo.name}`.toLowerCase();
  const out = new Set<string>();
  for (const [url, entry] of Object.entries(ciRunners)) {
    if (url.toLowerCase() !== want) continue;
    for (const l of entry.labels) out.add(l.toLowerCase());
  }
  return [...out].sort();
}
