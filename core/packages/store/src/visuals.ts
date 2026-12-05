// AU-19 (plan-autonomy §3): the Postgres `VisualStore`. A visual's body is masked run text
// (`run_text`, kind `report`) and its row points at it, so both expire together (`TEXT_TTL_DAYS`).
// `put` replaces a name on the item in one transaction and keeps at most `VISUAL_LIMITS.perItem`
// names per item (a step adds at most `perStep`).
import {
  type StoredVisual,
  VISUAL_KINDS,
  VISUAL_LIMITS,
  VISUAL_NAME_RE,
  VISUAL_STEP_KINDS,
  type VisualKind,
  type VisualStepKind,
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
      if (!VISUAL_NAME_RE.test(visual.name) || !(VISUAL_KINDS as readonly string[]).includes(visual.kind)) {
        throw new StoreInputError('run', 'visual: a known kind and a plain name');
      }
      if (!(VISUAL_STEP_KINDS as readonly string[]).includes(stepKind)) {
        throw new StoreInputError('run', 'visual: a triage or spec step');
      }
      const bytes = Buffer.byteLength(visual.body, 'utf8');
      const cap = visual.kind === 'html' ? VISUAL_LIMITS.htmlBytes : VISUAL_LIMITS.mermaidBytes;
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
        // The oldest names beyond the per-item cap go (their text expires on its own).
        await t.query(
          `DELETE FROM item_visuals WHERE work_item_id = $1 AND name IN (
             SELECT name FROM item_visuals WHERE work_item_id = $1 ORDER BY created_at DESC, name OFFSET $2)`,
          [workItemId, VISUAL_LIMITS.perItem],
        );
      });
    },

    async list(workItemId) {
      if (!isUuid(workItemId)) return [];
      const rows = await db.query<{
        name: string;
        kind: VisualKind;
        step_kind: VisualStepKind;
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
