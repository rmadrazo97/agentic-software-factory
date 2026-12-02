// E-CMP-a (plan v1.x, CMP acceptance), at the planning layer: on a fixture repo with dead code,
// scan, raise, accept, three pull requests, slots respected. The service, forge and skill halves are
// the CMP wave's; here every forge fact is an event and the lane count is a number.
import { describe, expect, it } from 'vitest';
import { parseCodeowners } from './codeowners.js';
import { parseCampaignDefinition } from './definition.js';
import {
  type Actor,
  applyEvent,
  type CampaignProgress,
  nextAction,
  planRun,
  startProgress,
  summarize,
} from './progress.js';
import { splitCampaign } from './split.js';
import { campaignSwitch, prepareCampaign } from './switch.js';
import { deadCodeFixture } from './testing/fixtures.js';

const founder: Actor = { kind: 'person', login: 'founder' };
const reviewer: Actor = { kind: 'person', login: 'web-owner' };

function step(state: CampaignProgress, ...events: Parameters<typeof applyEvent>[1][]): CampaignProgress {
  let s = state;
  for (const e of events) {
    const r = applyEvent(s, e);
    if (!r.ok) throw new Error(r.error);
    s = r.state;
  }
  return s;
}

describe('E-CMP-a: dead-code campaign on a fixture repo', () => {
  it('is off on a default install: nothing is planned', () => {
    expect(campaignSwitch(undefined).state).toBe('off');
    expect(
      campaignSwitch({
        migrateAttached: false,
        scanSchedule: undefined,
        approveMerge: { maxLines: 40 },
        ceilingMaxOpenPRs: 3,
      }).state,
    ).toBe('off');
  });

  it('scan, raise, accept, three pull requests, slots respected', () => {
    // Switch on: the skill is attached and the scan scheduled (both human-merged).
    const sw = campaignSwitch({
      migrateAttached: true,
      scanSchedule: '17 3 * * 1',
      approveMerge: { maxLines: 40 },
      ceilingMaxOpenPRs: 3,
    });
    if (sw.state !== 'on') throw new Error(sw.state);

    // Raise: the scan's definition and targets.
    const f = deadCodeFixture();
    const def = parseCampaignDefinition(f.campaign);
    if (!def.ok) throw new Error(def.problems.join());
    const prepared = prepareCampaign(def.value, sw.settings);
    if (!prepared.ok) throw new Error(prepared.problems.join());
    const plan = splitCampaign({
      definition: def.value,
      targets: f.targets,
      cap: prepared.cap,
      codeowners: parseCodeowners(f.codeowners),
      ignores: f.ignores,
    });
    expect(plan.items.length).toBe(3);
    expect(plan.items.every((i) => i.autoMerge === false && i.lines <= 40)).toBe(true);

    // Accept: a person, once. The lane's maxOpenPRs (2) is the slot.
    let s = startProgress(plan);
    expect(nextAction(s, { laneMaxOpenPRs: 2, ceilingMaxOpenPRs: 3, openInLane: 0 })).toEqual({
      kind: 'wait',
      reason: 'not-accepted',
    });
    s = step(s, { type: 'accepted', by: founder, lane: 'development' });
    const lane = (openInLane: number) => ({ laneMaxOpenPRs: 2, ceilingMaxOpenPRs: 3, openInLane });

    // Sweep, run 1: two slots, two pull requests; the third waits.
    const run1 = planRun(s, lane(0), 'several-prs-per-run');
    expect(run1.actions.map((a) => a.item.id)).toEqual(['dead-exports-2026-12-001', 'dead-exports-2026-12-002']);
    expect(run1.stop).toEqual({ kind: 'wait', reason: 'no-slot' });
    s = step(
      s,
      { type: 'pr-opened', itemId: 'dead-exports-2026-12-001', pr: 101 },
      { type: 'pr-opened', itemId: 'dead-exports-2026-12-002', pr: 102 },
    );
    expect(nextAction(s, lane(2))).toEqual({ kind: 'wait', reason: 'no-slot' });

    // CMP-1: the agent cannot merge; a person does, which frees a slot.
    expect(
      applyEvent(s, { type: 'pr-merged', itemId: 'dead-exports-2026-12-001', by: { kind: 'auto-merge' } }).ok,
    ).toBe(false);
    s = step(s, { type: 'pr-merged', itemId: 'dead-exports-2026-12-001', by: founder });

    // Run 2: one slot free, the third pull request opens.
    const run2 = planRun(s, lane(1), 'several-prs-per-run');
    expect(run2.actions.map((a) => a.item.id)).toEqual(['dead-exports-2026-12-003']);
    s = step(s, { type: 'pr-opened', itemId: 'dead-exports-2026-12-003', pr: 103 });
    expect(nextAction(s, lane(2))).toEqual({ kind: 'wait', reason: 'awaiting-review' });

    // Review: one merged, one refused (the reviewer adds an ignore entry outside this package).
    s = step(
      s,
      { type: 'pr-merged', itemId: 'dead-exports-2026-12-003', by: reviewer },
      { type: 'pr-closed', itemId: 'dead-exports-2026-12-002', by: reviewer },
    );
    expect(nextAction(s, lane(0))).toEqual({ kind: 'wait', reason: 'all-settled' });
    expect(summarize(s)).toMatchObject({ state: 'closable', percentDone: 100, linesMerged: 59 });

    // Done: a person closes the item.
    s = step(s, { type: 'closed', by: founder });
    expect(nextAction(s, lane(0))).toEqual({ kind: 'done' });
    expect(summarize(s).state).toBe('closed');
  });

  it('under one-pr-per-run, the same plan takes three runs', () => {
    const f = deadCodeFixture();
    const def = parseCampaignDefinition(f.campaign);
    if (!def.ok) throw new Error(def.problems.join());
    const plan = splitCampaign({
      definition: def.value,
      targets: f.targets,
      cap: { maxLines: 40, maxFiles: null, approveMergeMaxLines: 40 },
      codeowners: parseCodeowners(f.codeowners),
      ignores: f.ignores,
    });
    let s = step(startProgress(plan), { type: 'accepted', by: founder, lane: 'development' });
    const opened: string[] = [];
    for (let run = 0; run < 5; run++) {
      const r = planRun(s, { laneMaxOpenPRs: 5, ceilingMaxOpenPRs: 5, openInLane: opened.length }, 'one-pr-per-run');
      expect(r.actions.length).toBeLessThanOrEqual(1);
      const a = r.actions[0];
      if (!a) break;
      opened.push(a.item.id);
      s = step(s, { type: 'pr-opened', itemId: a.item.id, pr: 200 + run });
    }
    expect(opened.length).toBe(3);
  });
});
