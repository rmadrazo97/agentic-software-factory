// Which merged requests were taken back again by a merged undo, and by which one. Stored rows only.
import type { BriefUndo } from '@asf/api';

/**
 * The undo that took each request's change out, by the request's key. `undos`: every merged one, the
 * newest merge first. An undo only names requests that were merged before it was asked for, so by the
 * time one is read, any later undo of it was read already: it then takes back nothing any more.
 */
export function takenBackBy(undos: readonly { key: string; undo: BriefUndo }[]): ReadonlyMap<string, string> {
  const gone = new Map<string, string>();
  for (const { key, undo } of undos) {
    if (gone.has(key)) continue;
    for (const k of undo.kind === 'take-back' ? [undo.key] : (undo.keys ?? [])) if (!gone.has(k)) gone.set(k, key);
  }
  return gone;
}
