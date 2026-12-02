import { describe, expect, it } from 'vitest';
import { planCuration } from './plan.js';
import { materialize } from './publish.js';
import { buildStepInput } from './step-input.js';
import { curatorSwitch } from './switch.js';
import { loadFixture } from './testing/fixture.js';

const ON = curatorSwitch({ review: { triggers: ['schedule'], agent: 'core:context-review', maxOpenPRs: 1 } });

describe('inv-CUR-1: the step input holds counts and paths only', () => {
  it('carries no file text, no gap text, no other run text and nothing from private items', () => {
    const fx = loadFixture('control');
    const plan = planCuration({
      switch: ON,
      snapshot: fx.snapshot,
      counts: fx.counts,
      openCuratorPRs: 0,
      deny: [],
      now: fx.now,
    });
    const step = buildStepInput(plan, fx.counts);
    expect(step).not.toBeNull();
    const json = JSON.stringify(step);
    // Canaries sit in a context file, a pull request title, gap text and a private item.
    for (const canary of ['CANARY-FILE-TEXT', 'CANARY-PR-TITLE', 'CANARY-GAP-TEXT', 'CANARY-PRIVATE-GAP']) {
      expect(json).not.toContain(canary);
    }
    // Nor any line of any certified file (the skill reads files itself, in its mount).
    for (const f of fx.snapshot.files) {
      for (const line of f.content.split('\n')) {
        if (line.length > 12) expect(json).not.toContain(JSON.stringify(line).slice(1, -1));
      }
    }
    // The private rejection of src/billing/invoice.ts is not counted.
    expect(step?.counts['src/billing/invoice.ts']).toMatchObject({ rejected: 0, failedChecks: { 'unit tests': 1 } });
    expect(step).toMatchObject({
      kind: 'context-review',
      agent: 'core:context-review',
      lane: 'review',
      repo: 'control',
      commit: fx.snapshot.commit,
      limits: { maxChangedLines: 20, maxOpenPRs: 1, filesPerProposal: 1 },
      selected: { path: 'AGENTS.md', kinds: ['prune'], lines: [6, 8] },
    });
  });

  it('only every string is a code, a path, a commit, an instant or a check name', () => {
    const fx = loadFixture('app');
    const plan = planCuration({
      switch: ON,
      snapshot: fx.snapshot,
      counts: fx.counts,
      openCuratorPRs: 0,
      deny: [],
      now: fx.now,
    });
    const step = buildStepInput(plan, fx.counts);
    const strings: string[] = [];
    const walk = (v: unknown) => {
      if (typeof v === 'string') strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(step);
    for (const s of strings) expect(s).toMatch(/^[A-Za-z0-9._:/ -]+$/);
  });

  it('no run, no step input', () => {
    const fx = loadFixture('control');
    const blocked = planCuration({
      switch: ON,
      snapshot: fx.snapshot,
      counts: fx.counts,
      openCuratorPRs: 1,
      deny: [],
      now: fx.now,
    });
    expect(buildStepInput(blocked, fx.counts)).toBeNull();
  });
});

describe('materialize: data for the run/PR path, no writes', () => {
  it('builds the new content and a pull request text that waits for a person', () => {
    const fx = loadFixture('control');
    const plan = planCuration({
      switch: ON,
      snapshot: fx.snapshot,
      counts: fx.counts,
      openCuratorPRs: 0,
      deny: [],
      now: fx.now,
    });
    const out = materialize(plan.selected as NonNullable<typeof plan.selected>, fx.snapshot);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.publish.file.path).toBe('AGENTS.md');
    expect(out.publish.file.content).not.toContain('apps/legacy/README.md');
    expect(out.publish.file.content).not.toContain('runbook-v1');
    expect(out.publish.file.content).toContain('`src/main.ts`');
    expect(out.publish.pullRequest).toMatchObject({
      review: 'human',
      autoMerge: false,
      baseCommit: fx.snapshot.commit,
    });
    expect(out.publish.pullRequest.title).toBe('context-review: prune AGENTS.md (2 lines)');
    expect(out.publish.pullRequest.body).toContain('orphan lines 6, 8');
    expect(out.publish.pullRequest.body).not.toContain('CANARY');
  });

  it('refuses a moved file, a skeleton and a stale base', () => {
    const fx = loadFixture('control');
    const plan = planCuration({
      switch: ON,
      snapshot: fx.snapshot,
      counts: fx.counts,
      openCuratorPRs: 0,
      deny: [],
      now: fx.now,
    });
    const p = plan.selected as NonNullable<typeof plan.selected>;
    const moved = {
      ...fx.snapshot,
      files: fx.snapshot.files.map((f) => (f.path === 'AGENTS.md' ? { ...f, content: `# New\n${f.content}` } : f)),
    };
    expect(materialize(p, moved)).toEqual({ ok: false, reason: 'stale-edit' });
    expect(materialize(p, { ...fx.snapshot, commit: 'other' })).toEqual({ ok: false, reason: 'base-mismatch' });
    const skeleton = plan.proposals.find((x) => x.status === 'needs-text') as NonNullable<typeof plan.selected>;
    expect(materialize(skeleton, fx.snapshot)).toEqual({ ok: false, reason: 'needs-text' });
  });
});
