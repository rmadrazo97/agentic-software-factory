import { CURATOR_MAX_CHANGED_LINES } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { parseDoc } from './doc.js';
import { checkProposal } from './guard.js';
import { type PlanInput, planCuration } from './plan.js';
import { materialize } from './publish.js';
import { curatorSwitch } from './switch.js';
import { type Fixture, loadFixture } from './testing/fixture.js';

const ON = curatorSwitch({ review: { triggers: ['schedule'], agent: 'core:context-review', maxOpenPRs: 1 } });

function input(fx: Fixture, over: Partial<PlanInput> = {}): PlanInput {
  return { switch: ON, snapshot: fx.snapshot, counts: fx.counts, openCuratorPRs: 0, deny: [], now: fx.now, ...over };
}

describe('planCuration: switch and budget', () => {
  it('off: nothing is scanned or proposed', () => {
    const fx = loadFixture('app');
    const plan = planCuration(input(fx, { switch: curatorSwitch({}) }));
    expect(plan).toMatchObject({ decision: 'off', reason: 'curator-off', findings: [], proposals: [], selected: null });
  });

  it('CUR-2: empty counts mean no proposal, even with orphans in the tree', () => {
    const fx = loadFixture('app');
    const plan = planCuration(input(fx, { counts: {} }));
    expect(plan.decision).toBe('idle');
    expect(plan).toMatchObject({ reason: 'empty-counts', proposals: [], selected: null });
    expect(plan.findings.length).toBeGreaterThan(0);
  });

  it('CUR-2: one open curator pull request per repo blocks the next', () => {
    const fx = loadFixture('app');
    const plan = planCuration(input(fx, { openCuratorPRs: 1 }));
    expect(plan).toMatchObject({ decision: 'blocked', reason: 'open-pr-limit', selected: null });
    // A lane that asks for more still gets one.
    const wide = curatorSwitch({ r: { triggers: ['schedule'], agent: 'core:context-review', maxOpenPRs: 3 } });
    expect(planCuration(input(fx, { switch: wide, openCuratorPRs: 1 })).decision).toBe('blocked');
  });

  it('idle when nothing is found', () => {
    const fx = loadFixture('prune-caps');
    const clean = { ...fx.snapshot, files: fx.snapshot.files.filter((f) => f.path === 'AGENTS.md') };
    expect(planCuration(input(fx, { snapshot: clean }))).toMatchObject({ decision: 'idle', reason: 'no-findings' });
  });

  it('refuses a clock it cannot read', () => {
    const fx = loadFixture('app');
    expect(() => planCuration(input(fx, { now: 'tomorrow' }))).toThrow(/now/);
  });
});

describe('E-CUR-a: a file whose paths are gone gets a removal proposal that waits for a person', () => {
  it('selects the removal, as data, under human review', () => {
    const fx = loadFixture('app');
    const plan = planCuration(input(fx));
    expect(plan.decision).toBe('propose');
    const p = plan.selected;
    expect(p).toMatchObject({
      repo: 'shop',
      baseCommit: fx.snapshot.commit,
      path: 'services/old/AGENTS.md',
      kinds: ['remove-file'],
      status: 'ready',
      change: { type: 'delete' },
      changedLines: 4,
      review: 'human',
      autoMerge: false,
      origin: 'service',
      lane: 'review',
      agent: 'core:context-review',
    });
    const out = materialize(p as NonNullable<typeof p>, fx.snapshot);
    expect(out).toMatchObject({
      ok: true,
      publish: {
        file: { path: 'services/old/AGENTS.md', content: null },
        pullRequest: { review: 'human', autoMerge: false },
      },
    });
  });

  it('a gone area over the line cap is not removed by the curator', () => {
    const fx = loadFixture('app');
    const plan = planCuration(input(fx));
    expect(plan.findings).toContainEqual(
      expect.objectContaining({ code: 'orphan-file', path: 'services/big/AGENTS.md' }),
    );
    expect(plan.proposals.some((p) => p.path === 'services/big/AGENTS.md')).toBe(false);
  });
});

describe('proposals are bounded and one file each', () => {
  for (const name of ['control', 'app', 'prune-caps']) {
    it(`${name}: every proposal is one file, at most 20 lines, never a rewrite, and passes the guard`, () => {
      const fx = loadFixture(name);
      const plan = planCuration(input(fx));
      expect(plan.proposals.length).toBeGreaterThan(0);
      expect(new Set(plan.proposals.map((p) => p.path)).size).toBe(plan.proposals.length);
      for (const p of plan.proposals) {
        expect(p.changedLines).toBeLessThanOrEqual(CURATOR_MAX_CHANGED_LINES);
        expect(p.review).toBe('human');
        expect(p.autoMerge).toBe(false);
        if (p.status !== 'ready') continue;
        const checked = checkProposal(p, plan, fx.snapshot, []);
        expect(checked).toMatchObject({ ok: true });
        const out = materialize(p, fx.snapshot);
        expect(out.ok).toBe(true);
        if (out.ok && out.publish.file.content !== null) {
          // The file keeps a body: no proposal empties it.
          const after = parseDoc(out.publish.file.content);
          expect(after.lines.some((l) => l.trim() !== '' && !l.startsWith('#'))).toBe(true);
        }
      }
    });
  }

  it('a long prune stops at 20 lines; the rest waits for the next run', () => {
    const fx = loadFixture('prune-caps');
    const plan = planCuration(input(fx));
    const many = plan.proposals.find((p) => p.path === 'context/many.md');
    expect(many?.changedLines).toBe(20);
    expect(many?.change.type === 'edit' && many.change.edits.map((e) => (e.op === 'insert' ? 0 : e.line))).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 3),
    );
    expect(plan.selected?.path).toBe('context/many.md');
  });

  it('a prune never removes more than half a file: three gone lines of five remove two', () => {
    const fx = loadFixture('prune-caps');
    const half = planCuration(input(fx)).proposals.find((p) => p.path === 'context/half.md');
    expect(half?.change).toEqual({
      type: 'edit',
      edits: [
        { op: 'remove', line: 3, expect: '- Old: `lib/a.ts`.' },
        { op: 'remove', line: 4, expect: '- Old: `lib/b.ts`.' },
      ],
    });
  });

  it('control: ready removals rank before refresh skeletons; refresh and rule are invitations, not claims', () => {
    const fx = loadFixture('control');
    const plan = planCuration(input(fx));
    expect(plan.proposals.map((p) => [p.path, p.kinds, p.invites, p.status])).toEqual([
      ['AGENTS.md', ['prune'], ['rule'], 'ready'],
      ['context/glossary.md', ['resolve-conflict'], [], 'ready'],
      ['context/pricing.md', ['refresh'], ['refresh'], 'needs-text'],
      ['context/vendors.md', ['refresh'], ['refresh'], 'needs-text'],
    ]);
    expect(plan.selected?.path).toBe('AGENTS.md');
  });

  it('never proposes to remove a fixed root file, whatever its lines say', () => {
    const fx = loadFixture('prune-caps');
    const files = fx.snapshot.files.map((f) =>
      f.path === 'AGENTS.md' ? { ...f, content: '# Root\n\n- Code is in `lib/gone.ts`.\n' } : f,
    );
    const plan = planCuration(input(fx, { snapshot: { ...fx.snapshot, files } }));
    const root = plan.proposals.find((p) => p.path === 'AGENTS.md');
    expect(root?.change.type).not.toBe('delete');
  });

  it('is deterministic: the same input gives the same plan, ids included', () => {
    const fx = loadFixture('control');
    expect(planCuration(input(fx))).toEqual(planCuration(input(fx)));
    const reordered = { ...fx.snapshot, files: [...fx.snapshot.files].reverse() };
    expect(planCuration(input(fx, { snapshot: reordered }))).toEqual(planCuration(input(fx)));
  });
});

// Fix round `fix-map-cur` (correctness review w23 findings 2 and 3).
describe('a closed proposal is not re-opened; a run proposes inside its own scope', () => {
  it('the ID is keyed by content: the same file and change keep it after the branch moves on', () => {
    const fx = loadFixture('app');
    const first = planCuration(input(fx)).selected;
    const moved = planCuration(input(fx, { snapshot: { ...fx.snapshot, commit: 'f'.repeat(40) } })).selected;
    expect(first?.id).toMatch(/^cur-[0-9a-f]{16}$/);
    expect(moved?.id).toBe(first?.id);
    // A change to the file is a new proposal.
    const edited = {
      ...fx.snapshot,
      files: fx.snapshot.files.map((f) => (f.path === first?.path ? { ...f, content: `${f.content}\n` } : f)),
    };
    expect(planCuration(input(fx, { snapshot: edited })).selected?.id).not.toBe(first?.id);
  });

  it('a declined ID is never selected again: the next proposal is, or nothing', () => {
    const fx = loadFixture('app');
    const plan = planCuration(input(fx));
    const ids = plan.proposals.map((p) => p.id);
    const next = planCuration(input(fx, { declined: [ids[0] as string] }));
    expect(next.selected?.id).not.toBe(ids[0]);
    if (ids.length > 1) expect(next).toMatchObject({ decision: 'propose', selected: { id: ids[1] } });
    expect(planCuration(input(fx, { declined: ids }))).toMatchObject({
      decision: 'idle',
      reason: 'declined',
      selected: null,
    });
  });

  it('writable narrows the proposals to the run’s own paths (MAP: its app root)', () => {
    const fx = loadFixture('app');
    const all = planCuration(input(fx));
    const path = all.selected?.path as string;
    const narrowed = planCuration(input(fx, { writable: (p) => p !== path }));
    expect(narrowed.proposals.some((p) => p.path === path)).toBe(false);
    expect(planCuration(input(fx, { writable: () => false }))).toMatchObject({
      decision: 'idle',
      reason: 'nothing-in-bounds',
    });
  });
});
