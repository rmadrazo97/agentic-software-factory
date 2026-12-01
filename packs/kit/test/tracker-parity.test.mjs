// release-mark.mjs reads the tracker as packages/tracker-github maps it (request ahead-v08-kit 6):
// the one "Merged" label tracker-github exports, and the same status per issue. Parity is checked
// against the built package, so a change there fails here until the kit's port follows.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MERGED_LABEL, statusOf } from '../ci/release-mark.mjs';
import { importBuilt } from './helpers.mjs';

const tracker = await importBuilt('tracker-github', 'mapping.js', 'ASF_TRACKER_GITHUB_DIST');

const API = 'https://api.github.com';
const CFG = { apiUrl: API, tracker: { owner: 'acme', name: 'tracker' } };

describe('parity with @asf/tracker-github', {
  skip: tracker === null && '@asf/tracker-github is not built here',
}, () => {
  it('uses the one MERGED_LABEL tracker-github exports', () => {
    assert.equal(MERGED_LABEL, tracker.MERGED_LABEL);
  });

  it('reads the same status for every state, reason and label set', () => {
    const reasons = [null, 'completed', 'not_planned', 'duplicate', 'reopened', 'something-new'];
    const labelSets = [
      [],
      [MERGED_LABEL],
      ['factory', MERGED_LABEL],
      ['bug'],
      [{ name: MERGED_LABEL }],
      ['Factory:Merged'],
    ];
    let n = 0;
    for (const state of ['open', 'closed']) {
      for (const state_reason of reasons) {
        for (const labels of labelSets) {
          n += 1;
          const issue = {
            id: 1000 + n,
            number: n,
            state,
            state_reason,
            labels,
            user: { id: 7, type: 'User', login: 'p' },
            repository_url: `${API}/repos/acme/tracker`,
            closed_at: state === 'closed' ? '2026-11-02T10:00:00Z' : null,
            updated_at: '2026-11-02T10:00:00Z',
            title: 't',
            body: 'b',
          };
          const theirs = tracker.statusOfIssue(tracker.parseIssue(issue));
          assert.equal(statusOf(issue, CFG, n), theirs, JSON.stringify({ state, state_reason, labels }));
        }
      }
    }
  });
});
