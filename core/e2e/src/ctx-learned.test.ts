// Medium memory (DESIGN §4b), end to end on a Go app: the build reports what it `learned`; the
// service writes the lines into the run's own pull request as its recent note, says so under "It will
// remember", and once the owner merges, the next request's planning step is given that note.
// Nothing here is about Node: the app has a go.mod and Go files only. The shipped core pack does not
// explain `learned` yet (its text is pinned by X-1), so the pack published here adds the line.
import { readFileSync } from 'node:fs';
import { FIELD_LABELS } from '@asf/api';
import { git } from '@asf/seams';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { REPORT, World } from './support/world.js';

const GO_APP = {
  'go.mod': 'module example.com/shop\n\ngo 1.23\n',
  'main.go': 'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println(total([]int{250, 199})) }\n',
  'price.go':
    'package main\n\n// total adds prices in cents.\nfunc total(cents []int) int {\n\tsum := 0\n\tfor _, c := range cents {\n\t\tsum += c\n\t}\n\treturn sum\n}\n',
  'price_test.go':
    'package main\n\nimport "testing"\n\nfunc TestTotal(t *testing.T) {\n\tif total([]int{1, 2}) != 3 {\n\t\tt.Fatal("sum")\n\t}\n}\n',
  'AGENTS.md': '# Agents\n\nRun `go test ./...` before you finish.\n',
};
const CHANGE_KIT = readFileSync(new URL('../../../packs/core/kit/change.md', import.meta.url), 'utf8');
const LEARNED = ['Prices are integers in cents, never floats.', 'The CLI prints totals with fmt.Println only.'];

describe.skipIf(!hasDatabase)('medium memory: what a change learned reaches the next plan', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('a Go app: the build’s learned lines are merged with its change and given to the next triage', async () => {
    w = await World.create('ctx_learned', {
      files: GO_APP,
      packFiles: { 'kit/change.md': `${CHANGE_KIT}- ${FIELD_LABELS.learned} At most 3 short lines.\n` },
    });
    w.script('edit', {
      build: { ...REPORT, testsRun: [{ command: 'go test ./...', passed: true }], learned: LEARNED },
    });

    const { key } = await w.accepted('Show the total in euros as well as cents');
    await w.tick();
    const pr = await w.pr(key);
    const recent = pr.files.filter((f) => f.startsWith('context/recent/'));
    expect(recent).toHaveLength(1);
    expect(recent[0]).toMatch(new RegExp(`^context/recent/\\d{4}-\\d{2}-\\d{2}-${key}\\.md$`, 'u'));
    const body = w.forge.prText(w.repo, pr.number).body;
    expect(body).toContain('### It will remember');
    for (const l of LEARNED) expect(body).toContain(`- ${l}`);

    await w.mergeOnApproval(key);
    expect((await w.item(key)).item.state).toBe('merged');
    const main = await w.forge.defaultBranch(w.repo);
    const gitDir = w.forge.originDir(w.repo);
    const note = (await git(['cat-file', 'blob', `${main.sha}:${recent[0]}`], { gitDir })).stdout;
    for (const l of LEARNED) expect(note).toContain(`- Learned: ${l}`);

    // The next request's plan is given the merged note as a recent one.
    const next = await w.request('Add a discount to the total');
    expect((await w.item(next)).item.state).toBe('triaged');
    const given = (await w.events()).filter((e) => e.event === 'notes.given').at(-1)?.data as
      | { commit: string; recent: number; given: number }
      | undefined;
    expect(given?.commit).toBe(main.sha);
    expect(given?.recent).toBeGreaterThanOrEqual(1);
  }, 180_000);
});
