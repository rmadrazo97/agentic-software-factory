// Test support (V8-14, inv-70): a door's item as `request` records it once the tracker made it:
// key, tracker ID, app and requester, no text. The store has no other way to make a person's item.
// Keys are `GH-<n>`, unique in this process (the tracker's numbering in the scenarios).
import type { Actor, Store, WorkItem } from '@asf/api';

let made = 0;

export async function doorItem(
  store: Pick<Store, 'putItemRef' | 'personId' | 'getWorkItem'>,
  /** `requester`: the person who asked (default the `requesterId`'s opaque ID; a door's item names the configured owner's forge ID). */
  i: { app: string; requesterId: number; actor: Actor; key?: string; requester?: string },
): Promise<WorkItem> {
  made += 1;
  const key = i.key ?? `GH-${made}`;
  const requester = i.requester ?? (await store.personId(i.requesterId)).id;
  const { ref } = await store.putItemRef({
    key,
    trackerId: `test-${key.toLowerCase()}`,
    app: i.app,
    gated: false,
    eventKind: null,
    requester,
    requesterId: i.requesterId,
    actor: i.actor,
  });
  const item = await store.getWorkItem(ref.workItemId);
  if (!item) throw new Error('doorItem: the item was not stored');
  return item;
}
