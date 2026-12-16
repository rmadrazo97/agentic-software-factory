// AU-19 (plan-autonomy §3): what happens to the visuals a `triage` or `spec` step returned while
// the `visual` pack was attached, and how the API serves them.
//
// Recording: the list is checked for shape (`VisualsSchema`), then each visual on its own
// (`visualProblem`) before and after masking; a visual that breaks a rule is dropped and logged
// with its rule code, never repaired. Kept ones are stored masked, as run text that expires like
// the rest (`TEXT_TTL_DAYS`). Recording never fails the step: a visual is an extra, the brief or
// spec is the work.
//
// Serving: only while the applied configuration pins the pack (otherwise the route reads as not
// found, as on a default install), and with the brief's visibility (`mayShowBrief`): an unaccepted
// or private agent item's visuals reach the CLI door only.
import {
  ApiError,
  EXPLAIN_VISUAL_NAME, // AU-20
  type ItemVisualsView,
  type StoredVisual, // AU-20
  TEXT_TTL_DAYS,
  type Visual,
  type VisualStepKind,
  VisualsSchema,
  visualProblem,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { mayShowBrief } from '../run/status.js';

const DAY_MS = 24 * 3_600_000;

/** The visuals kept from one step's raw `visuals` value (masked), and the rules that dropped others. */
export function checkVisuals(
  raw: unknown,
  mask: (s: string) => string,
): { kept: Visual[]; dropped: { name: string; rule: string }[] } {
  if (raw === null || raw === undefined) return { kept: [], dropped: [] };
  const shape = VisualsSchema.safeParse(raw);
  if (!shape.success) return { kept: [], dropped: [{ name: '(list)', rule: 'shape' }] };
  const kept: Visual[] = [];
  const dropped: { name: string; rule: string }[] = [];
  const seen = new Set<string>();
  for (const v of shape.data) {
    if (seen.has(v.name)) {
      dropped.push({ name: v.name, rule: 'duplicate-name' });
      continue;
    }
    seen.add(v.name);
    const before = visualProblem(v);
    if (before) {
      dropped.push({ name: v.name, rule: before });
      continue;
    }
    const masked: Visual = { ...v, body: mask(v.body) };
    const after = visualProblem(masked);
    if (after) {
      dropped.push({ name: v.name, rule: after });
      continue;
    }
    kept.push(masked);
  }
  return { kept, dropped };
}

/** Checks and stores one step's visuals. Never throws; returns how many were stored. */
export async function recordVisuals(
  ctx: Pick<ServiceContext, 'visuals' | 'mask' | 'clock' | 'log'>,
  i: { item: Pick<WorkItem, 'id' | 'key'>; stepId: string | null; stepKind: VisualStepKind; raw: unknown },
): Promise<number> {
  const { kept, dropped } = checkVisuals(i.raw, ctx.mask);
  for (const d of dropped) {
    ctx.log.warn('visual.dropped', { key: i.item.key, step: i.stepKind, name: d.name, rule: d.rule });
  }
  if (kept.length === 0) return 0;
  if (!ctx.visuals) {
    ctx.log.warn('visual.unstored', { key: i.item.key, step: i.stepKind, count: kept.length });
    return 0;
  }
  const expiresAt = new Date(ctx.clock.now().getTime() + TEXT_TTL_DAYS * DAY_MS);
  let stored = 0;
  for (const visual of kept) {
    try {
      await ctx.visuals.put({ workItemId: i.item.id, stepId: i.stepId, stepKind: i.stepKind, visual, expiresAt });
      stored++;
    } catch (e) {
      ctx.log.error('visual.store_failed', {
        key: i.item.key,
        name: visual.name,
        error: e instanceof Error ? e.name : 'unknown',
      });
    }
  }
  if (stored > 0) ctx.log.info('visual.stored', { key: i.item.key, step: i.stepKind, count: stored });
  return stored;
}

/**
 * `GET /v1/items/<key>/visuals`: the item's stored visuals. Not found while the applied
 * configuration does not pin the visual pack (the default install serves nothing new).
 * AU-20 review M1: never the `explain` record (AU-20's routes serve it, code at Build only).
 */
export async function itemVisuals(
  ctx: Pick<ServiceContext, 'visuals' | 'store' | 'factory'>,
  key: string,
  door: 'cli' | 'slack' | 'mcp' | 'console',
): Promise<ItemVisualsView> {
  const all = await storedItemVisuals(ctx, key, door);
  return { key: all.key, visuals: all.visuals.filter((v) => v.kind !== 'explain' && v.name !== EXPLAIN_VISUAL_NAME) };
}

/** AU-20: every stored row of the item (the `explain` record too), under the visuals' guards. */
export async function storedItemVisuals(
  ctx: Pick<ServiceContext, 'visuals' | 'store' | 'factory'>,
  key: string,
  door: 'cli' | 'slack' | 'mcp' | 'console',
): Promise<{ key: string; visuals: StoredVisual[] }> {
  if (!ctx.factory.current()?.addOnPacks?.visual) throw new ApiError('not-found', 'no such action');
  const item = await ctx.store.getWorkItemByKey(key);
  if (!item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  // As `status`: the owner's doors (the CLI and the console) show an agent item's visuals.
  if (!mayShowBrief(item, door === 'cli' || door === 'console') || !ctx.visuals) {
    return { key: item.key, visuals: [] };
  }
  return { key: item.key, visuals: await ctx.visuals.list(item.id) };
}
