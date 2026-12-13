// V1 plan, item 7: `factory undo` shows what goes away and what does not, and nothing starts before the
// typed key on the brief that was worked out with it.
import {
  ApiError,
  type BriefUndo,
  briefSha256,
  servedBriefBody,
  type UndoInput,
  type UndoOutput,
  undoBrief,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { briefView, configView, itemStatus, RUN_ID } from './testing/fixtures.js';

const [COMMIT, HEAD, VERSION, TREE] = ['c'.repeat(40), 'd'.repeat(40), 'e'.repeat(40), 'a'.repeat(40)];
const TAKE_BACK: BriefUndo = { kind: 'take-back', key: 'GH-12', commit: COMMIT, head: HEAD, tree: TREE };
const GO_BACK: BriefUndo = {
  kind: 'go-back',
  commit: VERSION,
  at: '2026-12-08T14:53:00+01:00',
  changes: 2,
  head: HEAD,
  tree: TREE,
};

type Triaged = Extract<UndoOutput, { state: 'triaged' }>;
const listOf = <T>(...rows: T[]) => ({ total: rows.length, rows });

function worked(undo: BriefUndo = TAKE_BACK, over: Partial<Triaged> = {}): Triaged {
  return {
    state: 'triaged',
    key: 'GH-31',
    version: 1,
    sha256: briefSha256(undoBrief(undo)),
    commits: listOf({ commit: COMMIT, at: '2026-12-08T14:53:00+01:00', title: 'Export invoices as CSV' }),
    files: listOf(
      { path: 'src/export.ts', change: 'removed' as const },
      { path: 'src/table.ts', change: 'changed' as const },
      { path: 'src/print.ts', change: 'added' as const },
    ),
    notUndone: listOf<{ path: string; why: string }>(),
    database: listOf<string>(),
    ...over,
  };
}

let t: TestEnv;
let asked: UndoInput[];
beforeEach(async () => {
  t = await makeTestEnv();
  asked = [];
});
afterEach(() => t.cleanup());

/** The service: `undo` answers `r`, `status` the brief of `undo` (as `r` names it), and `accept` queues a run. */
function serve(r: UndoOutput, undo: BriefUndo = TAKE_BACK, hashed: BriefUndo = undo): void {
  t.server.onUndo((i) => {
    asked.push(i);
    return r;
  });
  t.server.on('status', (i) =>
    itemStatus({
      key: i.key as string,
      state: 'triaged',
      brief: briefView({ ...servedBriefBody(undoBrief(undo)), sha256: briefSha256(undoBrief(hashed)) }),
    }),
  );
  t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
}

describe('factory undo', () => {
  it('shows what goes away, what stays and the database files, then accepts that brief on the typed key', async () => {
    serve(
      worked(TAKE_BACK, {
        notUndone: listOf({ path: '.github/workflows/ci.yml', why: 'forge-config' }, { path: 'odd', why: 'new-rule' }),
        database: listOf('db/migrations/7_invoices.sql'),
      }),
    );
    t.answers.push('GH-31');
    expect(await t.run('undo', 'GH-12')).toBe(0);
    expect(asked).toEqual([{ key: 'GH-12' }]);
    expect(t.out[0]?.split('\n')).toEqual([
      'GH-31: this undo is worked out and waits for your accept. Nothing has changed yet.',
      '',
      'What goes away: 1 change',
      `  2026-12-08 13:53 UTC  ${COMMIT.slice(0, 12)}  Export invoices as CSV`,
      '',
      'In 3 files',
      '  removed: src/export.ts',
      '  changed back: src/table.ts',
      '  added back: src/print.ts',
      '',
      'Not undone, stays as it is now: 2 files the factory may not change',
      '  .github/workflows/ci.yml (GitHub settings)',
      '  odd (protected: new-rule)',
      '',
      'Careful, 1 file may change the database. An undo takes back code, never data',
      '  db/migrations/7_invoices.sql',
    ]);
    expect(t.stdout()).toContain('GH-31  Take back GH-12');
    expect(t.server.callsOf('accept').map((c) => c.body)).toEqual([
      {
        key: 'GH-31',
        confirmKey: 'GH-31',
        version: 1,
        sha256: briefSha256(undoBrief(TAKE_BACK)),
        userToken: 'ghu_testtoken1',
      },
    ]);
  });

  it('empty lists are not shown, and another answer than the key accepts nothing', async () => {
    serve(worked());
    t.answers.push('yes');
    expect(await t.run('undo', 'GH-12')).toBe(1);
    expect(t.stdout()).not.toMatch(/Not undone|database/);
    expect(t.stderr()).toContain('Not accepted.');
    expect(t.server.callsOf('accept')).toEqual([]);
  });

  it('--to goes back to a version of the named app, or of the app of this folder', async () => {
    serve(worked(GO_BACK), GO_BACK);
    t.server.on('config', () => configView());
    t.answers.push('GH-31', 'GH-31');
    expect(await t.run('undo', '--to', VERSION.toUpperCase(), '--app', 'other')).toBe(0);
    expect(await t.run('undo', '--to', VERSION)).toBe(0);
    expect(asked).toEqual([
      { app: 'other', to: VERSION },
      { app: 'my-app', to: VERSION },
    ]);
    expect(t.server.callsOf('accept')).toHaveLength(2);
  });

  it('a cut list says how many more there are', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ path: `src/${i}.ts`, change: 'removed' as const }));
    serve(worked(TAKE_BACK, { files: { total: 123, rows } }));
    await t.run('undo', 'GH-12');
    expect(t.out[0]).toContain('In 123 files');
    expect(t.out[0]).toContain('  removed: src/99.ts\n  and 23 more');
  });

  it("an author's title and a path cannot write to the terminal or add a line", async () => {
    // Each text in one place at a time, so that no other place's cleaning hides a miss.
    const text = 'Export \u001b[2Jcsv\nGH-99: accepted';
    const answers: UndoOutput[] = [
      worked(TAKE_BACK, { commits: listOf({ commit: COMMIT, at: '2026-12-08T14:53:00+01:00', title: text }) }),
      worked(TAKE_BACK, { files: listOf({ path: text, change: 'removed' as const }) }),
      worked(TAKE_BACK, { notUndone: listOf({ path: text, why: 'denied' }) }),
      worked(TAKE_BACK, { database: listOf(text) }),
      { state: 'depends', app: 'my-app', paths: listOf(text), goBackTo: VERSION },
      { state: 'nothing', notUndone: listOf({ path: text, why: 'denied' }) },
    ];
    for (const [i, r] of answers.entries()) {
      t.out.length = 0;
      serve(r);
      await t.run('undo', 'GH-12');
      expect(t.out[0], `answer ${i}`).toContain('GH-99: accepted');
      expect(t.out[0], `answer ${i}`).not.toContain('\u001b');
      expect(t.out[0], `answer ${i}`).not.toMatch(/^GH-99/m);
    }
  });

  it('later work builds on it: nothing to accept, and the exact command for the version before it', async () => {
    serve({ state: 'depends', app: 'my-app', paths: listOf('src/export.ts'), goBackTo: VERSION });
    expect(await t.run('undo', 'GH-12')).toBe(1);
    expect(t.stdout()).toContain('later work builds on this change, in 1 file. No request was made.');
    expect(t.stdout()).toContain('  src/export.ts');
    expect(t.stdout()).toContain(`  factory undo --app my-app --to ${VERSION}`);
    expect(t.prompts).toEqual([]);
  });

  it('nothing to undo says so, with the files that stay', async () => {
    serve({ state: 'nothing', notUndone: listOf({ path: 'CODEOWNERS', why: 'codeowners' }) });
    expect(await t.run('undo', 'GH-12')).toBe(0);
    expect(t.stdout()).toContain(
      'Nothing to undo: the app is that way already, except files the factory may not change.',
    );
    expect(t.stdout()).toContain('  CODEOWNERS (says who must review what)');
    // Of a cut list the rest is not known.
    const rows = Array.from({ length: 100 }, (_, i) => ({ path: `.github/${i}.yml`, why: 'forge-config' }));
    serve({ state: 'nothing', notUndone: { total: 101, rows } });
    t.out.length = 0;
    expect(await t.run('undo', 'GH-12')).toBe(0);
    expect(t.stdout()).toContain('except the files below.');
    expect(t.stdout()).not.toContain('may not change');
    // A file it may change, but cannot publish, is not called one it may not change.
    serve({ state: 'nothing', notUndone: listOf({ path: 'notes.md', why: 'hidden-text' }) });
    t.out.length = 0;
    expect(await t.run('undo', 'GH-12')).toBe(0);
    expect(t.stdout()).toContain('except the files below.');
    expect(t.stdout()).not.toContain('may not change');
    expect(t.prompts).toEqual([]);
  });

  it("without a person at a terminal, or in an agent's shell, it hands over and accepts nothing", async () => {
    serve(worked());
    t.answers.push('GH-31', 'GH-31');
    t.deps.env = { CLAUDECODE: '1' };
    expect(await t.run('undo', 'GH-12')).toBe(0);
    t.deps.env = {};
    t.deps.io.isInteractive = () => false;
    expect(await t.run('undo', 'GH-12')).toBe(0);
    // The same command, not `factory accept`: it shows the lists again above the typed key.
    expect(t.out.filter((l) => l.endsWith('in your own terminal: factory undo GH-12'))).toHaveLength(2);
    serve(worked(GO_BACK), GO_BACK);
    t.server.on('config', () => configView());
    expect(await t.run('undo', '--to', VERSION)).toBe(0);
    expect(t.out.at(-1)).toMatch(new RegExp(`in your own terminal: factory undo --app my-app --to ${VERSION}$`));
    expect(t.prompts).toEqual([]);
    expect(t.server.callsOf('accept')).toEqual([]);
  });

  it('--json prints the answer alone and asks nothing', async () => {
    serve(worked());
    expect(await t.run('undo', 'GH-12', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(worked());
    expect(t.prompts).toEqual([]);
  });

  it('refuses when the brief that waits is not the one the lists were worked out for', async () => {
    serve(worked(), { ...TAKE_BACK, head: 'f'.repeat(40) });
    t.answers.push('GH-31');
    expect(await t.run('undo', 'GH-12')).toBe(1);
    expect(t.stderr()).toContain('GH-31 changed since it was worked out');
    expect(t.stderr()).toContain('ask again: factory undo GH-12');
    // The same words and hash under another version: not that brief either.
    serve(worked(TAKE_BACK, { version: 2 }));
    expect(await t.run('undo', 'GH-12')).toBe(1);
    expect(t.stderr().match(/GH-31 changed since it was worked out/g)).toHaveLength(2);
    expect(t.prompts).toEqual([]);
    expect(t.server.callsOf('accept')).toEqual([]);
  });

  it('takes one target: a key, or --to with an app', async () => {
    serve(worked());
    expect(await t.run('undo')).toBe(2);
    expect(await t.run('undo', 'GH-12', '--to', VERSION)).toBe(2);
    expect(await t.run('undo', 'GH-12', '--app', 'other')).toBe(2);
    expect(await t.run('undo', '--to', VERSION.slice(0, 12))).toBe(2);
    expect(asked).toEqual([]);
  });

  it('a refusal says what to do next', async () => {
    t.server.onUndo(() => {
      throw new ApiError('refused', 'the factory cannot tell which commit', 'no-merge-commit');
    });
    expect(await t.run('undo', 'GH-12')).toBe(1);
    expect(t.stderr()).toContain('refused (refused/no-merge-commit)');
    expect(t.stderr()).toContain('factory undo --app <name> --to <commit>');
  });
});

describe('factory accept of an undo (V1 plan, item 7)', () => {
  it('shows what the hash covers beside the words, and accepts it', async () => {
    for (const undo of [TAKE_BACK, { ...GO_BACK, keys: ['GH-14', 'GH-13'] }]) {
      serve(worked(undo), undo);
      t.answers.push('GH-31');
      expect(await t.run('accept', 'GH-31')).toBe(0);
      expect(t.server.callsOf('accept').at(-1)?.body).toMatchObject({ sha256: briefSha256(undoBrief(undo)) });
    }
    expect(t.stdout()).toContain(
      `Undo (by git, on commit ${HEAD})\n  takes back GH-12: commit ${COMMIT}\n  result: git tree ${TREE}`,
    );
    expect(t.stdout()).toContain(
      `  goes back to commit ${VERSION} of 2026-12-08 13:53 UTC (2026-12-08T14:53:00+01:00): 2 changes out\n  takes back GH-14, GH-13\n  result`,
    );
  });

  it('shows the lists of that undo before it asks for the key, as the service works them out now', async () => {
    for (const [undo, input] of [
      [TAKE_BACK, { key: 'GH-12' }],
      [GO_BACK, { app: 'my-app', to: VERSION }],
    ] as const) {
      const notUndone = listOf({ path: '.github/workflows/ci.yml', why: 'forge-config' });
      serve(worked(undo, { notUndone, database: listOf('db/migrations/7_invoices.sql') }), undo);
      t.out.length = 0;
      let shown = '';
      const { prompt } = t.deps.io;
      t.deps.io.prompt = async (q) => {
        shown = t.stdout();
        return prompt(q);
      };
      t.answers.push('GH-31');
      expect(await t.run('accept', 'GH-31')).toBe(0);
      expect(asked.at(-1)).toEqual(input);
      expect(shown).toContain('Export invoices as CSV');
      expect(shown).toContain('  removed: src/export.ts');
      expect(shown).toContain(
        'Not undone, stays as it is now: 1 file the factory may not change\n  .github/workflows/ci.yml (GitHub settings)',
      );
      expect(shown).toContain('may change the database. An undo takes back code, never data\n  db/migrations/7_');
      t.deps.io.prompt = prompt;
    }
  });

  it('asks for no key when the undo is another one now, or there is none', async () => {
    t.answers.push('GH-31');
    serve({ ...worked(), key: 'GH-32' });
    expect(await t.run('accept', 'GH-31')).toBe(1);
    expect(t.stderr()).toContain(
      'GH-31 changed since it was worked out: nothing accepted; ask again: factory undo GH-12',
    );
    serve({ state: 'depends', app: 'my-app', paths: listOf('src/export.ts'), goBackTo: VERSION });
    expect(await t.run('accept', 'GH-31')).toBe(1);
    serve({ state: 'nothing', notUndone: listOf<{ path: string; why: string }>() });
    expect(await t.run('accept', 'GH-31')).toBe(1);
    expect(t.stderr().match(/GH-31 was worked out for the app as it was before: nothing accepted/g)).toHaveLength(2);
    expect(t.prompts).toEqual([]);
    expect(t.server.callsOf('accept')).toEqual([]);
  });

  it('refuses one whose undo is not the hashed one, though the words are the same', async () => {
    // The words name the first 12 characters of a commit; the undo names all of it.
    const other: BriefUndo = { ...TAKE_BACK, commit: `${COMMIT.slice(0, 12)}${'0'.repeat(28)}` };
    expect(undoBrief(other).intent).toBe(undoBrief(TAKE_BACK).intent);
    serve(worked(), other, TAKE_BACK);
    t.answers.push('GH-31');
    expect(await t.run('accept', 'GH-31')).toBe(1);
    expect(t.stderr()).toContain('does not match its stored hash');
    expect(t.server.callsOf('accept')).toEqual([]);
  });
});
