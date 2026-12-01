// `factory status [key] [--watch]`: health and open items, or one item with its log events.
// `--watch` pages forward with `sinceLogId` and stops when the item reaches an end state.
import type { ActionOutput, ApiClient, ItemState } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { renderEvent, renderFactoryStatus, renderItemHeader } from '../render.js';
import { itemStatus } from './accept.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

const END_STATES: readonly ItemState[] = ['merged', 'failed', 'cancelled'];

export interface StatusOptions {
  watch?: boolean;
  json?: boolean;
}

/** What the header shows apart from elapsed time; it is printed again only when this changes. */
function headerKey(s: ItemStatus): string {
  const r = s.run;
  const st = s.step;
  return [
    s.item.state,
    s.item.reason,
    r?.id,
    r?.state,
    r?.waitKind,
    r?.prUrl,
    r?.tier,
    r?.headSha,
    r?.startFrom,
    r?.attempts,
    r?.questions?.length,
    r?.controlPr?.number,
    // v0.5: the auto-merge report and an agent item's evidence label and occurrences.
    r?.wouldAutoMerge ?? s.item.wouldAutoMerge,
    (r?.autoMergeBlockers ?? s.item.autoMergeBlockers)?.join(','),
    s.item.evidence,
    s.item.occurrences,
    // v0.6: the sandbox line (a new denial reprints the header with its count).
    r?.isolation ?? s.item.isolation,
    r?.egress ?? s.item.egress,
    r?.containment ?? s.item.containment,
    r?.deniedEgress ?? s.item.deniedEgress,
    st?.kind,
    st?.seq,
    st?.state,
    s.brief?.status,
  ].join('|');
}

export async function statusCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string | undefined,
  o: StatusOptions,
): Promise<ExitCode> {
  if (!key) {
    if (o.watch) throw new CliError('--watch needs a key: factory status <key> --watch');
    const s = await client.status({});
    if (s.kind !== 'factory') throw new CliError('the service answered status without health');
    deps.io.out(o.json ? JSON.stringify(s, null, 2) : renderFactoryStatus(s));
    // Exit 0 even when a check is not ok: the checks are shown, and setup runs this as its last step.
    return EXIT.ok;
  }

  let s = await itemStatus(client, key);
  if (o.json && !o.watch) {
    deps.io.out(JSON.stringify(s, null, 2));
    return EXIT.ok;
  }
  deps.io.out(renderItemHeader(s, deps.now()));
  if (s.events.length > 0) {
    deps.io.out('events');
    for (const e of s.events) deps.io.out(renderEvent(e));
  }
  if (!o.watch) return EXIT.ok;

  let shown = headerKey(s);
  let since = s.lastLogId;
  while (!END_STATES.includes(s.item.state)) {
    await deps.sleep(deps.pollMs);
    s = await itemStatus(client, key, since);
    if (headerKey(s) !== shown) {
      deps.io.out('');
      deps.io.out(renderItemHeader(s, deps.now()));
      shown = headerKey(s);
    }
    for (const e of s.events) if (e.id > since) deps.io.out(renderEvent(e));
    since = Math.max(since, s.lastLogId);
  }
  return s.item.state === 'merged' ? EXIT.ok : EXIT.refused;
}
