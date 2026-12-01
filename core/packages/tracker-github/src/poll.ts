// The poll of one label (plan 3.2): items created in the tracker are found here. Keyset paging on
// `updated_at` (ascending, `since` inclusive) rather than page offsets, so an issue updated while
// the poll pages cannot shift another past it unseen. Offsets are used only inside a run of
// issues sharing one `updated_at`. The cursor is GitHub's own `updated_at`: no local clock.
// GitHub reads `since` as "updated at or after" (inclusive), so the cursor's own second is read
// again and items come back more than once, which the seam allows. Residual: offsets inside a run
// of more than one page (100 issues) sharing one second can skip an issue if another in the run is
// updated while the run pages; the skipped issue is seen on its next change.
import type { Kit } from './auth.js';
import { call, malformed } from './errors.js';
import { decodeCursor, encodeCursor, type GhIssue, isTrackerIssue, parseIssue } from './mapping.js';
import type { ResolvedOptions } from './options.js';

/** Safety stop on calls per poll, whatever `maxItemsPerPoll` says. */
const MAX_PAGES_PER_POLL = 50;

function hasNext(link: unknown): boolean {
  return typeof link === 'string' && /<[^>]+>;\s*rel="next"/.test(link);
}

/**
 * Labelled issues of the tracker repo changed at or after `cursor`, oldest change first, one per
 * issue (its latest version), and the cursor for the next poll. Pull requests are skipped.
 */
export async function pollChanged(
  kit: Kit,
  o: ResolvedOptions,
  cursor: string | null,
): Promise<{ issues: GhIssue[]; cursor: string | null }> {
  let since = decodeCursor(cursor);
  let page = 1;
  const byId = new Map<number, GhIssue>();
  let last: string | null = since;
  for (let calls = 0; calls < MAX_PAGES_PER_POLL; calls++) {
    const res = await call('GET issues', () =>
      kit.rest.issues.listForRepo({
        owner: o.repo.owner,
        repo: o.repo.name,
        labels: o.label,
        state: 'all',
        sort: 'updated',
        direction: 'asc',
        per_page: 100,
        page,
        ...(since === null ? {} : { since }),
      }),
    );
    if (res.status !== 200 || !Array.isArray(res.data)) throw malformed('issue list');
    const issues = (res.data as unknown[]).map(parseIssue);
    for (const i of issues) {
      if (since !== null && i.updatedAt.getTime() < new Date(since).getTime()) {
        throw malformed('issue list order');
      }
      if (!isTrackerIssue(i, o)) continue;
      // Updated mid-poll: keep the later version.
      const prev = byId.get(i.id);
      if (!prev || prev.updatedAt.getTime() <= i.updatedAt.getTime()) byId.set(i.id, i);
    }
    const tail = issues.at(-1);
    if (!tail || !hasNext(res.headers.link)) {
      if (tail) last = tail.updatedAtRaw;
      break;
    }
    last = tail.updatedAtRaw;
    if (since !== null && tail.updatedAt.getTime() <= new Date(since).getTime()) {
      // A full page inside one `updated_at`: the only place offsets are used.
      page += 1;
      continue;
    }
    if (byId.size >= o.maxItemsPerPoll) break;
    since = tail.updatedAtRaw;
    page = 1;
  }
  const issues = [...byId.values()].sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || a.id - b.id);
  return { issues, cursor: last === null ? null : encodeCursor(last) };
}
