// VS-6: a watch item's fixed fields (its `event.item_opened` wake-up). That row is written before the
// item exists, so it names no item: the item is found by its key and first sighting through the
// watch's store (`depItemOf`), then the row by its `dedupKey` near that time. Null when it cannot
// be told (not a watch item, no store, no row): callers then fail closed (no exception, no exemption).
import { type DepWatchStore, type SreWakeup, SreWakeupSchema, type Store } from '@asf/api';

const AROUND_MS = 24 * 60 * 60 * 1000;

export async function watchWakeupOf(
  d: { store: Partial<Pick<Store, 'digestRows'>>; defence?: { readonly depWatch?: Partial<DepWatchStore> } },
  workItemId: string,
): Promise<SreWakeup | null> {
  const depWatch = d.defence?.depWatch;
  if (!workItemId || !depWatch?.depItemOf || !d.store.digestRows) return null;
  const item = await depWatch.depItemOf(workItemId);
  if (!item) return null;
  const at = item.firstSeenAt.getTime();
  const rows = await d.store.digestRows({
    from: new Date(at - AROUND_MS),
    to: new Date(at + AROUND_MS),
    events: ['event.item_opened'],
    limit: 5000,
  });
  for (const r of rows) {
    if (r.decision !== 'ok') continue;
    const w = SreWakeupSchema.safeParse(r.data);
    if (w.success && w.data.kind === 'security-update' && w.data.dedupKey === item.depKey && w.data.app === item.app)
      return w.data;
  }
  return null;
}
