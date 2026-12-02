import { describe, expect, it } from 'vitest';
import { checkCandidate, type GuardResult } from './guard.js';
import { type CuratorPlan, planCuration } from './plan.js';
import { materialize } from './publish.js';
import type { RepoSnapshot } from './scan.js';
import { curatorSwitch } from './switch.js';
import { loadFixture } from './testing/fixture.js';

const ON = curatorSwitch({ review: { triggers: ['schedule'], agent: 'core:context-review', maxOpenPRs: 1 } });

function setup(name = 'control'): { plan: CuratorPlan; snapshot: RepoSnapshot; commit: string } {
  const fx = loadFixture(name);
  const plan = planCuration({
    switch: ON,
    snapshot: fx.snapshot,
    counts: fx.counts,
    openCuratorPRs: 0,
    deny: [],
    now: fx.now,
  });
  return { plan, snapshot: fx.snapshot, commit: fx.snapshot.commit };
}

function codes(r: GuardResult): string[] {
  return r.ok ? [] : r.refusals.map((x) => x.code);
}

const PRICING_REFRESH = (commit: string) => ({
  path: 'context/pricing.md',
  baseCommit: commit,
  change: {
    type: 'edit',
    edits: [
      {
        op: 'replace',
        line: 6,
        expect: '- The starter plan costs 49 EUR a month.',
        text: '- The starter plan costs 59 EUR a month.',
      },
    ],
  },
  summary: 'Refresh the starter price.',
});

describe('checkCandidate: the skill proposes, the service grades', () => {
  it('accepts a bounded refresh of an overdue file, as a human-reviewed proposal', () => {
    const { plan, snapshot, commit } = setup();
    const r = checkCandidate(PRICING_REFRESH(commit), plan, snapshot, []);
    expect(r).toMatchObject({
      ok: true,
      proposal: {
        path: 'context/pricing.md',
        kinds: ['refresh'],
        status: 'ready',
        changedLines: 2,
        origin: 'skill',
        review: 'human',
        autoMerge: false,
        summary: 'Refresh the starter price.',
      },
    });
    if (!r.ok) return;
    const out = materialize(r.proposal, snapshot);
    expect(out.ok && out.publish.file.content).toContain('59 EUR');
    // The owner's stale_after is untouched: a person re-certifies by merging and resetting it.
    expect(out.ok && out.publish.file.content).toContain('stale_after: 2026-10-01');
  });

  it('accepts a rule line added to the AGENTS.md the counts point at', () => {
    const { plan, snapshot, commit } = setup();
    const r = checkCandidate(
      {
        path: 'AGENTS.md',
        baseCommit: commit,
        change: { type: 'edit', edits: [{ op: 'insert', after: 9, text: ['- Run the invoice unit tests first.'] }] },
      },
      plan,
      snapshot,
      [],
    );
    expect(r).toMatchObject({ ok: true, proposal: { kinds: ['rule'], changedLines: 1 } });
  });

  it('accepts a skill removal of a service-flagged orphan line', () => {
    const { plan, snapshot, commit } = setup();
    const r = checkCandidate(
      {
        path: 'AGENTS.md',
        baseCommit: commit,
        change: {
          type: 'edit',
          edits: [{ op: 'remove', line: 6, expect: '- The legacy portal is documented in `apps/legacy/README.md`.' }],
        },
      },
      plan,
      snapshot,
      [],
    );
    expect(r).toMatchObject({ ok: true, proposal: { kinds: ['prune'] } });
  });

  it('refuses anything that certifies, approves or routes its own change', () => {
    const { plan, snapshot, commit } = setup();
    for (const extra of [
      { autoMerge: true },
      { approve: true },
      { review: 'none' },
      { labels: ['auto-merge'] },
      { certified: true },
      { stale_after: '2030-01-01' },
    ]) {
      expect(codes(checkCandidate({ ...PRICING_REFRESH(commit), ...extra }, plan, snapshot, []))).toEqual([
        'self-certify',
      ]);
    }
    // Nested too.
    const nested = PRICING_REFRESH(commit);
    (nested.change as Record<string, unknown>).merge = true;
    expect(codes(checkCandidate(nested, plan, snapshot, []))).toEqual(['self-certify']);
  });

  it('refuses more than one file, unknown fields and a moved base', () => {
    const { plan, snapshot, commit } = setup();
    expect(codes(checkCandidate([PRICING_REFRESH(commit), PRICING_REFRESH(commit)], plan, snapshot, []))).toEqual([
      'multiple-files',
    ]);
    expect(codes(checkCandidate([PRICING_REFRESH(commit)], plan, snapshot, []))).toEqual([]);
    expect(codes(checkCandidate({ ...PRICING_REFRESH(commit), paths: ['a.md'] }, plan, snapshot, []))).toEqual([
      'malformed',
    ]);
    expect(codes(checkCandidate({ ...PRICING_REFRESH(commit), baseCommit: 'deadbeef' }, plan, snapshot, []))).toEqual([
      'base-mismatch',
    ]);
  });

  it('never touches instruction or settings paths, decisions, or unknown files', () => {
    const { plan, snapshot, commit } = setup();
    const at = (path: string) => ({
      path,
      baseCommit: commit,
      change: { type: 'edit', edits: [{ op: 'insert', after: 0, text: ['- x'] }] },
    });
    expect(codes(checkCandidate(at('CLAUDE.md'), plan, snapshot, []))).toEqual(['not-context']);
    expect(codes(checkCandidate(at('.claude/AGENTS.md'), plan, snapshot, []))).toEqual(['forbidden-path']);
    expect(codes(checkCandidate(at('.claude/settings.json'), plan, snapshot, []))).toEqual(['forbidden-path']);
    expect(codes(checkCandidate(at('skills/deploy/AGENTS.md'), plan, snapshot, []))).toEqual(['settings-path']);
    expect(codes(checkCandidate(at('.github/workflows/ci.yml'), plan, snapshot, []))).toEqual(['forbidden-path']);
    expect(codes(checkCandidate(at('context/decisions/0001-ledger.md'), plan, snapshot, []))).toEqual([
      'decision-record',
    ]);
    expect(codes(checkCandidate(at('context/new.md'), plan, snapshot, []))).toEqual(['unknown-file']);
    expect(codes(checkCandidate(PRICING_REFRESH(commit), plan, snapshot, ['context/pricing.md']))).toEqual([
      'forbidden-path',
    ]);
  });

  it('refuses edits the service did not flag: a conflict winner, a live line, a rule nobody asked for', () => {
    const { plan, snapshot, commit } = setup();
    // system-map line 3 won the Lead conflict.
    const winner = {
      path: 'context/system-map.md',
      baseCommit: commit,
      change: { type: 'edit', edits: [{ op: 'remove', line: 3, expect: '- **Lead**: a contact with a signed NDA.' }] },
    };
    expect(codes(checkCandidate(winner, plan, snapshot, []))).toEqual(['not-flagged']);
    // A live line of AGENTS.md (its path exists).
    const live = {
      path: 'AGENTS.md',
      baseCommit: commit,
      change: { type: 'edit', edits: [{ op: 'remove', line: 7, expect: '- Entry point: `src/main.ts`.' }] },
    };
    expect(codes(checkCandidate(live, plan, snapshot, []))).toEqual(['not-flagged']);
    // A replace of an orphan line is not a prune; only an overdue file is refreshed.
    const rewordOrphan = {
      path: 'AGENTS.md',
      baseCommit: commit,
      change: {
        type: 'edit',
        edits: [
          {
            op: 'replace',
            line: 6,
            expect: '- The legacy portal is documented in `apps/legacy/README.md`.',
            text: '- The portal is documented in `src/main.ts`.',
          },
        ],
      },
    };
    expect(codes(checkCandidate(rewordOrphan, plan, snapshot, []))).toEqual(['not-flagged']);
    // An insert into a file with no overdue or rule finding.
    const insert = {
      path: 'context/roadmap.md',
      baseCommit: commit,
      change: { type: 'edit', edits: [{ op: 'insert', after: 5, text: ['- New fact.'] }] },
    };
    expect(codes(checkCandidate(insert, plan, snapshot, []))).toEqual(['not-flagged']);
    // Deleting a file that is not an orphan, and the fixed root file.
    expect(
      codes(
        checkCandidate(
          { path: 'context/glossary.md', baseCommit: commit, change: { type: 'delete' } },
          plan,
          snapshot,
          [],
        ),
      ),
    ).toEqual(['fixed-file', 'delete-not-flagged']);
    expect(
      codes(
        checkCandidate(
          { path: 'context/pricing.md', baseCommit: commit, change: { type: 'delete' } },
          plan,
          snapshot,
          [],
        ),
      ),
    ).toEqual(['delete-not-flagged']);
  });

  it('never changes stale_after or the frontmatter', () => {
    const { plan, snapshot, commit } = setup();
    const bump = {
      path: 'context/pricing.md',
      baseCommit: commit,
      change: {
        type: 'edit',
        edits: [{ op: 'replace', line: 2, expect: 'stale_after: 2026-10-01', text: 'stale_after: 2027-10-01' }],
      },
    };
    expect(codes(checkCandidate(bump, plan, snapshot, []))).toEqual(['frontmatter']);
    const smuggle = {
      path: 'context/pricing.md',
      baseCommit: commit,
      change: { type: 'edit', edits: [{ op: 'insert', after: 7, text: ['stale_after: 2030-01-01'] }] },
    };
    expect(codes(checkCandidate(smuggle, plan, snapshot, []))).toEqual(['stale-after']);
    const above = {
      path: 'context/pricing.md',
      baseCommit: commit,
      change: { type: 'edit', edits: [{ op: 'insert', after: 1, text: ['owner: me'] }] },
    };
    expect(codes(checkCandidate(above, plan, snapshot, []))).toEqual(['frontmatter']);
    // A file with no frontmatter cannot gain one.
    const open = {
      path: 'AGENTS.md',
      baseCommit: commit,
      change: { type: 'edit', edits: [{ op: 'insert', after: 0, text: ['---'] }] },
    };
    expect(codes(checkCandidate(open, plan, snapshot, []))).toEqual(['stale-after']);
  });

  it('caps a proposal at 20 changed lines and refuses a rewrite', () => {
    const { plan, snapshot, commit } = setup();
    const tooMany = {
      path: 'context/pricing.md',
      baseCommit: commit,
      change: {
        type: 'edit',
        edits: [
          { op: 'insert', after: 7, text: Array.from({ length: 20 }, (_, i) => `- fact ${i}`) },
          { op: 'insert', after: 6, text: ['- one more'] },
        ],
      },
    };
    expect(codes(checkCandidate(tooMany, plan, snapshot, []))).toEqual(['over-line-cap']);
    // Replacing every body line of an overdue file is a rewrite, not a refresh.
    const rewrite = {
      path: 'context/pricing.md',
      baseCommit: commit,
      change: {
        type: 'edit',
        edits: [
          { op: 'replace', line: 4, expect: '# Pricing', text: '# Prices' },
          { op: 'replace', line: 6, expect: '- The starter plan costs 49 EUR a month.', text: '- a' },
          { op: 'replace', line: 7, expect: '- Annual plans get two months free.', text: '- b' },
        ],
      },
    };
    expect(codes(checkCandidate(rewrite, plan, snapshot, []))).toEqual(['rewrite']);
    // Emptying a body is a removal, which only an orphan file may get.
    const empty = {
      path: 'context/vendors.md',
      baseCommit: commit,
      change: {
        type: 'edit',
        edits: [
          { op: 'remove', line: 4, expect: '# Vendors' },
          { op: 'remove', line: 6, expect: '- Payments go through the card processor.' },
        ],
      },
    };
    expect(codes(checkCandidate(empty, plan, snapshot, []))).toEqual(['rewrite']);
  });

  it('refuses hidden text and multi-line text; masks secrets in added lines', () => {
    const { plan, snapshot, commit } = setup();
    const add = (text: string) => ({
      path: 'context/pricing.md',
      baseCommit: commit,
      change: { type: 'edit', edits: [{ op: 'insert', after: 7, text: [text] }] },
    });
    expect(codes(checkCandidate(add(`- price ${String.fromCodePoint(0x202e)}reversed`), plan, snapshot, []))).toEqual([
      'hidden-text',
    ]);
    expect(codes(checkCandidate(add('- a\n- b'), plan, snapshot, []))).toEqual(['multiline-text']);
    expect(codes(checkCandidate(add(`- ${'x'.repeat(500)}`), plan, snapshot, []))).toEqual(['line-too-long']);
    const masked = checkCandidate(add('- Questions go to ops@example.com.'), plan, snapshot, []);
    expect(masked).toMatchObject({ ok: true, masked: 1 });
    expect(masked.ok && JSON.stringify(masked.proposal.change)).not.toContain('ops@example.com');
  });

  it('refuses a line whose text moved since the plan', () => {
    const { plan, snapshot, commit } = setup();
    const moved = PRICING_REFRESH(commit);
    (moved.change.edits[0] as { expect: string }).expect = '- The starter plan costs 39 EUR a month.';
    expect(codes(checkCandidate(moved, plan, snapshot, []))).toEqual(['expect-mismatch']);
  });

  it('refuses everything when the plan is not proposing', () => {
    const fx = loadFixture('control');
    const blocked = planCuration({
      switch: ON,
      snapshot: fx.snapshot,
      counts: fx.counts,
      openCuratorPRs: 1,
      deny: [],
      now: fx.now,
    });
    expect(codes(checkCandidate(PRICING_REFRESH(fx.snapshot.commit), blocked, fx.snapshot, []))).toEqual([
      'not-proposing',
    ]);
    const off = planCuration({
      switch: curatorSwitch({}),
      snapshot: fx.snapshot,
      counts: fx.counts,
      openCuratorPRs: 0,
      deny: [],
      now: fx.now,
    });
    expect(codes(checkCandidate(PRICING_REFRESH(fx.snapshot.commit), off, fx.snapshot, []))).toEqual(['not-proposing']);
  });
});
