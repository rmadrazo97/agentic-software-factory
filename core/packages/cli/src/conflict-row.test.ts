// AU-12: a pull request the service handed to a person for a conflict with its base says so plainly.
import type { ActionOutput, NeedsYouRow } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderNeedsYou } from './render.js';

const row = (needs?: 'conflict'): NeedsYouRow => ({
  kind: 'run-pr',
  id: 'run-pr:0b0d7a52-0000-4000-8000-000000000001:full-review',
  key: 'ASF-1',
  app: 'my-app',
  runId: '0b0d7a52-0000-4000-8000-000000000001',
  title: 'PR title',
  prNumber: 7,
  prUrl: 'https://github.com/o/r/pull/7',
  tier: 'full-review',
  tierReasons: [],
  state: 'waiting',
  waitKind: 'ci',
  ...(needs ? { needs } : {}),
});
const out = (r: NeedsYouRow) =>
  renderNeedsYou({ rows: [r], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false } as ActionOutput<'needsYou'>);

describe('needs you: conflict (AU-12)', () => {
  it('the row names the conflict; without it the row is as before', () => {
    expect(out(row('conflict'))).toContain('ASF-1');
    expect(out(row('conflict'))).toContain('needs you: conflict (merge the base branch and push)');
    expect(out(row())).not.toContain('conflict');
  });
});
