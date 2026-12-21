// AU-19 (plan-autonomy §3): the Postgres `VisualStore`. A visual's body is masked run text
// (`run_text`, kind `report`) and its row points at it, so both expire together (`TEXT_TTL_DAYS`).
// `put` replaces a name on the item in one transaction and keeps at most `VISUAL_LIMITS.perItem`
// names per item (a step adds at most `perStep`). NP-D2: the requester's `design` is never evicted.
import {
  DESIGN_VISUAL_NAME, // NP-D2
  EXPLAIN_LIMITS, // AU-20
  EXPLAIN_VISUAL_NAME, // AU-20 review L3
  STORED_VISUAL_KINDS, // AU-20
  STORED_VISUAL_STEP_KINDS, // AU-20
  type StoredVisual,
  type StoredVisualKind,
  type StoredVisualStepKind,
  VISUAL_LIMITS,
  VISUAL_NAME_RE,
  type VisualStore,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';

export function visualStore(db: Db): VisualStore {
  return {
    async put({ workItemId, stepId, stepKind, visual, expiresAt }) {
      if (!isUuid(workItemId) || (stepId !== null && !isUuid(stepId))) {
        throw new StoreInputError('run', 'visual: the item and step are UUIDs');
      }
      // AU-20: `explain` (the service's record) is a stored kind too, from a `verify` step as well.
      if (!VISUAL_NAME_RE.test(visual.name) || !(STORED_VISUAL_KINDS as readonly string[]).includes(visual.kind)) {
        throw new StoreInputError('run', 'visual: a known kind and a plain name');
      }
      if (!(STORED_VISUAL_STEP_KINDS as readonly string[]).includes(stepKind)) {
        throw new StoreInputError('run', 'visual: a triage, spec or verify step');
      }
      if (stepKind === 'verify' && visual.kind !== 'explain') {
        throw new StoreInputError('run', 'visual: a verify step stores an explainer only');
      }
      // AU-20 review L3: the name `explain` is the explain record's alone, and the record has no other.
      if ((visual.name === EXPLAIN_VISUAL_NAME) !== (visual.kind === 'explain')) {
        throw new StoreInputError('run', 'visual: the name explain is reserved for the explainer');
      }
      const bytes = Buffer.byteLength(visual.body, 'utf8');
      const cap =
        visual.kind === 'explain'
          ? EXPLAIN_LIMITS.storedBytes
          : visual.kind === 'html'
            ? VISUAL_LIMITS.htmlBytes
            : VISUAL_LIMITS.mermaidBytes;
      if (bytes === 0 || bytes > cap) throw new StoreInputError('run', 'visual: over its size cap');
      await db.atomic(async (t) => {
        const text = await t.query<{ id: string }>(
          `INSERT INTO run_text (kind, body, expires_at) VALUES ('report', $1, $2) RETURNING id`,
          [visual.body, expiresAt],
        );
        await t.query(
          `INSERT INTO item_visuals (work_item_id, name, kind, step_kind, step_id, text_id, bytes)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (work_item_id, name) DO UPDATE
             SET kind = EXCLUDED.kind, step_kind = EXCLUDED.step_kind, step_id = EXCLUDED.step_id,
                 text_id = EXCLUDED.text_id, bytes = EXCLUDED.bytes, created_at = now()`,
          [workItemId, visual.name, visual.kind, stepKind, stepId, text[0]?.id, bytes],
        );
        // The oldest names beyond the per-item cap go (their text expires on its own). AU-20 review
        // L3: the explain record is outside the cap; it neither counts nor goes. NP-D2: the
        // requester's `design` counts but never goes (sorted first), so the agents' visuals keep
        // to the cap less one beside it and the served list stays within `perItem`.
        await t.query(
          `DELETE FROM item_visuals WHERE work_item_id = $1 AND name IN (
             SELECT name FROM item_visuals WHERE work_item_id = $1 AND kind <> 'explain'
              ORDER BY (name = $3) DESC, created_at DESC, name OFFSET $2)`,
          [workItemId, VISUAL_LIMITS.perItem, DESIGN_VISUAL_NAME],
        );
      });
    },

    async list(workItemId) {
      if (!isUuid(workItemId)) return [];
      const rows = await db.query<{
        name: string;
        kind: StoredVisualKind; // AU-20
        step_kind: StoredVisualStepKind; // AU-20
        bytes: number;
        created_at: Date;
        body: string;
      }>(
        `SELECT v.name, v.kind, v.step_kind, v.bytes, v.created_at, t.body
           FROM item_visuals v JOIN run_text t ON t.id = v.text_id
          WHERE v.work_item_id = $1 AND t.expires_at > now()
          ORDER BY v.name`,
        [workItemId],
      );
      return rows.map(
        (r): StoredVisual => ({
          name: r.name,
          kind: r.kind,
          stepKind: r.step_kind,
          bytes: Number(r.bytes),
          createdAt: new Date(r.created_at).toISOString(),
          body: r.body,
        }),
      );
    },
  };
}
