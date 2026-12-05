// Decisions 68 and 75: the auto-merge switch, the repos marked review-optional and the digest's
// `merge.auto` rows, as the CLI prints them. Codes, keys and app names only.
import { type AutoMergeSwitchView, type DigestView, terminalLine as line, type MergeAutoRow } from '@asf/api';

/** The switch and the review-optional repos, one line (factory `status` and the digest). */
export function renderAutoMergeSwitch(v: AutoMergeSwitchView): string {
  const optional = v.apps.filter((a) => a.reviews === 'optional').map((a) => line(a.app));
  const repos = `review-optional repos: ${optional.length === 0 ? 'none' : optional.join(', ')}`;
  if (v.mode === 'low-risk')
    return `low-risk (merges the lowest tier with no click, on review-optional repos only); ${repos}`;
  // autonomy AU-5
  if (v.mode === 'agent-reviewed') {
    return `agent-reviewed (merges the lowest tier once the review agent approved the head and nothing is flagged, on review-optional repos only); ${repos}`;
  }
  return `report-only (nothing merges without your approval); ${repos}`;
}

function rowLine(r: MergeAutoRow): string {
  const what = r.merged
    ? 'merged'
    : // An unmarked repo's `reviews-required` alone is the switch staying report-only there.
      `refused ${r.refusals.join(', ')}${r.refusals.length === 1 && r.refusals[0] === 'reviews-required' ? ' (reviews required on this repo)' : ''}`;
  return `  ${r.at}  ${r.key.padEnd(9)} ${line(r.app)}  ${what}`;
}

/** The digest's switch block: the switch line, then every `merge.auto` row of the week. */
export function renderMergeAutoDigest(m: NonNullable<DigestView['mergeAuto']>): string[] {
  const merged = m.rows.filter((r) => r.merged).length;
  const out = [`Auto-merge: ${renderAutoMergeSwitch(m.switch)}`];
  const total = m.rows.length + m.more;
  out.push(
    `  merge.auto this week: ${total} (${merged} merged, ${m.rows.length - merged} refused${m.more ? `, ${m.more} more not listed` : ''})`,
  );
  out.push(...m.rows.map(rowLine));
  return out;
}
