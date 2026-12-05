// The digest's auto-merge switch block (decisions 68 and 75): the applied Policy's switch, which
// repos are marked review-optional (`apps.<name>.reviews`), and every `merge.auto` row of the
// window, oldest first: the item's key and app, merged or not, and the refusal codes (an unmarked
// repo's `reviews-required` is expected there, not an error). Codes, keys and names only.
import { DIGEST_MERGE_AUTO_MAX, type DigestView, type MergeAutoRow } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { autoMergeSwitchView } from '../gates/auto-merge.js';

const LIMIT = 50_000;

export type MergeAutoDigestContext = Pick<ServiceContext, 'store' | 'factory'>;

/** The block for `[start, end)`; undefined with no applied config. Throws when rows cannot be read. */
export async function mergeAutoDigest(
  ctx: MergeAutoDigestContext,
  start: Date,
  end: Date,
): Promise<DigestView['mergeAuto']> {
  const config = ctx.factory.current();
  if (!config) return undefined;
  const rows = await ctx.store.digestRows({ from: start, to: end, events: ['merge.auto'], limit: LIMIT });
  if (rows.length >= LIMIT) throw new Error('digest: too many merge.auto rows');
  const ordered = [...rows].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
  const items = new Map<string, { key: string; app: string } | null>();
  const itemOf = async (id: string) => {
    const item = await ctx.store.getWorkItem(id);
    items.set(id, item ? { key: item.key, app: item.app } : null);
  };
  // AU-12 (#22): the first rows' items are read at once (the digest's store batches them); the
  // walk reads any further one it needs (a row whose item is gone is skipped) as before.
  const first = [
    ...new Set(ordered.flatMap((r) => (r.event === 'merge.auto' && r.workItemId !== null ? [r.workItemId] : []))),
  ].slice(0, DIGEST_MERGE_AUTO_MAX);
  await Promise.all(first.map(itemOf));
  const out: MergeAutoRow[] = [];
  let more = 0;
  for (const r of ordered) {
    if (r.event !== 'merge.auto' || r.workItemId === null) continue;
    if (out.length >= DIGEST_MERGE_AUTO_MAX) {
      more += 1;
      continue;
    }
    if (!items.has(r.workItemId)) await itemOf(r.workItemId);
    const item = items.get(r.workItemId);
    if (!item) continue;
    out.push({ ...item, at: r.at.toISOString(), merged: r.data.merged, refusals: [...r.data.refusals] });
  }
  return { switch: autoMergeSwitchView(config), rows: out, more };
}
