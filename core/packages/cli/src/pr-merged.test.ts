// A failed run whose pull request was merged on the forge all the same (`prMerged`): `factory
// needs-you`, its detail and its summary, say "(PR merged)" on the row; any other row does not.
// The renderers are called directly: no stub server needed.
import type { ActionOutput, NeedsYouRow } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderNeedsYou } from './render.js';
import { summarizeNeedsYou } from './render-topdown.js';
import { RUN_ID } from './testing/fixtures.js';

type FailedRunRow = Extract<NeedsYouRow, { kind: 'failed-run' }>;
const PR_URL = 'https://github.com/acme/my-app/pull/4';

function needs(extra: Partial<FailedRunRow>): ActionOutput<'needsYou'> {
  return {
    rows: [
      {
        kind: 'failed-run',
        id: `failed-run:${RUN_ID}`,
        key: 'GH-7',
        app: 'my-app',
        runId: RUN_ID,
        title: 'Add export',
        reason: 'checks',
        branch: 'factory/GH-7-x',
        branchUrl: 'https://github.com/acme/my-app/tree/factory/GH-7-x',
        prNumber: 4,
        prUrl: PR_URL,
        ...extra,
      },
    ],
    briefsTotal: 0,
    openSessionPrs: 0,
    forgeUnavailable: false,
  };
}

describe('factory needs-you: a failed run whose pull request was merged', () => {
  it('the detail and the summary say (PR merged)', () => {
    const n = needs({ prMerged: true });
    expect(renderNeedsYou(n)).toContain(
      `failed (checks)  branch factory/GH-7-x  ${PR_URL} (PR merged)  factory retry GH-7`,
    );
    expect(summarizeNeedsYou(n, 'more').join('\n')).toContain('→ (PR merged) failed (checks): factory retry GH-7');
  });

  it('a no-change run says it too', () => {
    const n = needs({ reason: 'no-change', prMerged: true, noChange: { reason: 'already met', next: 'close' } });
    expect(renderNeedsYou(n)).toContain('Add export (PR merged)  no-change: already met');
    expect(summarizeNeedsYou(n, 'more').join('\n')).toContain('→ (PR merged) no-change: already met');
  });

  it('a row without it, or from an older service, does not', () => {
    for (const n of [needs({}), needs({ prMerged: false })]) {
      expect(renderNeedsYou(n)).not.toContain('PR merged');
      expect(summarizeNeedsYou(n, 'more').join('\n')).not.toContain('PR merged');
    }
  });
});
