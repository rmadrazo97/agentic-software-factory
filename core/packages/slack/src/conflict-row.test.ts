// AU-12: a pull request the service handed to a person for a conflict with its base says so plainly.
import type { NeedsYouRow } from '@asf/api';
import { describe, expect, it } from 'vitest';
import * as t from './templates.js';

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

describe('needs you: conflict (AU-12)', () => {
  it('the row names the conflict; without it the row is as before', () => {
    expect(t.needsYouRow(row('conflict'))).toContain('needs you: conflict');
    expect(t.needsYouRow(row())).not.toContain('conflict');
    expect(t.needsYouRow(row())).toBe(
      t.needsYouRow(row('conflict')).replace(' · needs you: conflict (merge the base branch and push)', ''),
    );
  });
});
