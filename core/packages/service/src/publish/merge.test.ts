// AU-12: a conflict fix's publish on FakeForge. The step's checkout is the merge of the base into
// the run's head (`prepareMerge`); the publisher makes that merge again itself, refuses conflict
// markers left behind, and pushes a merge commit (parents: the head, then the base).
import { git, readTar, type TarEntry, tarFromEntries } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import { hasConflictMarkers, prepareMerge } from './merge.js';
import { PublishError } from './publisher.js';
import { type Env, file, REPO, setup } from './testing/helpers.js';

let env: Env | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

/** A run whose pull request and the base both changed line two of `src/index.ts`. */
async function conflicted() {
  const e = await setup({ files: { 'README.md': 'hello\n', 'src/index.ts': 'a\nb\nc\n', '.env': 'X=1\n' } });
  env = e;
  const built = await e.step((f) => {
    f.set('src/index.ts', file('src/index.ts', 'a\nBRANCH\nc\n'));
    f.set('src/new.ts', file('src/new.ts', 'new\n'));
  });
  expect(built.kind).toBe('published');
  const head = e.run().headSha as string;
  await e.forge.pushAs(REPO, 'main', {
    authorId: e.forge.owner.id,
    files: { 'src/index.ts': 'a\nMAIN\nc\n', 'docs/base.md': 'from the base\n' },
  });
  const base = (await e.forge.defaultBranch(REPO)).sha;
  const pr = e.run().prNumber as number;
  expect((await e.forge.getPR(REPO, pr)).mergeable).toBe(false);
  const { gitDir } = await e.forge.mirror(REPO);
  const merge = await prepareMerge(gitDir, head, base);
  if (!merge) throw new Error('no merge');
  const tar = await e.publisher.checkout({ repo: REPO, commit: merge.commit, deny: e.deny });
  const files = new Map<string, TarEntry>((await readTar(tar)).map((x) => [x.path, x]));
  return { e, head, base, merge, files, pr };
}

const text = (f: TarEntry | undefined) => (f && 'content' in f ? Buffer.from(f.content).toString('utf8') : '');

describe('conflict fix publish (AU-12)', () => {
  it('the checkout is the merge with markers in the conflicted file, both sides elsewhere, denied paths left out', async () => {
    const { merge, files } = await conflicted();
    expect(merge.conflicted).toEqual(['src/index.ts']);
    expect(hasConflictMarkers(Buffer.from(text(files.get('src/index.ts'))))).toBe(true);
    expect(text(files.get('docs/base.md'))).toBe('from the base\n');
    expect(text(files.get('src/new.ts'))).toBe('new\n');
    expect(files.has('.env')).toBe(false);
  });

  it('a resolution is pushed as a merge commit (the head, then the base); the pull request merges again', async () => {
    const { e, head, base, merge, files, pr } = await conflicted();
    files.set('src/index.ts', file('src/index.ts', 'a\nBRANCH\nMAIN\nc\n'));
    const r = await e.publisher.publishStep(e.runId, e.newStep('fix'), tarFromEntries([...files.values()]), {
      merge: { commit: merge.commit, base, conflicted: merge.conflicted },
    });
    expect(r).toMatchObject({ kind: 'published', prNumber: pr });
    const now = e.run().headSha as string;
    const origin = e.forge.originDir(REPO);
    const parents = (await git(['rev-list', '--parents', '-n', '1', now], { gitDir: origin })).stdout.trim().split(' ');
    expect(parents.slice(1)).toEqual([head, base]);
    expect(await e.headFile('src/index.ts')).toBe('a\nBRANCH\nMAIN\nc\n');
    expect(await e.headFile('docs/base.md')).toBe('from the base\n');
    expect(await e.headFile('.env')).toBe('X=1\n'); // a denied path is kept, never deleted
    expect((await e.forge.getPR(REPO, pr)).mergeable).toBe(true);
  });

  it('a resolution that adds a likely secret is refused: nothing pushed', async () => {
    const { e, head, base, merge, files } = await conflicted();
    const key = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
    files.set('src/index.ts', file('src/index.ts', `a\nBRANCH\n'${key}'\nc\n`));
    const r = await e.publisher.publishStep(e.runId, e.newStep('fix'), tarFromEntries([...files.values()]), {
      merge: { commit: merge.commit, base, conflicted: merge.conflicted },
    });
    expect(r).toEqual({ kind: 'refused', check: 'secret-finding', paths: ['src/index.ts'] });
    expect(e.run().headSha).toBe(head);
  });

  it('markers left in a conflicted file are refused (conflict-unresolved): nothing pushed', async () => {
    const { e, head, base, merge, files } = await conflicted();
    const r = await e.publisher.publishStep(e.runId, e.newStep('fix'), tarFromEntries([...files.values()]), {
      merge: { commit: merge.commit, base, conflicted: merge.conflicted },
    });
    expect(r).toEqual({ kind: 'refused', check: 'conflict-unresolved', paths: ['src/index.ts'] });
    expect(e.run().headSha).toBe(head);
    expect(e.store.logs.some((l) => l.event === 'publish.refused')).toBe(true);
  });

  it('a merge the publisher cannot make again from the head and the base is refused (never trusted)', async () => {
    const { e, base, merge, files } = await conflicted();
    files.set('src/index.ts', file('src/index.ts', 'a\nBRANCH\nMAIN\nc\n'));
    const { gitDir } = await e.forge.mirror(REPO);
    const other = (
      await git(['commit-tree', `${merge.tree}`, '-p', base, '-F', '-'], { gitDir, input: 'not the merge\n' })
    ).stdout.trim();
    await expect(
      e.publisher.publishStep(e.runId, e.newStep('fix'), tarFromEntries([...files.values()]), {
        merge: { commit: other, base, conflicted: merge.conflicted },
      }),
    ).rejects.toBeInstanceOf(PublishError);
  });

  it('markers: only git’s open and close lines count', () => {
    expect(hasConflictMarkers(Buffer.from('a\n<<<<<<< 1234\nb\n'))).toBe(true);
    expect(hasConflictMarkers(Buffer.from('a\n>>>>>>>\n'))).toBe(true);
    expect(hasConflictMarkers(Buffer.from('Title\n=======\n<<<<<<<< eight\n << not\n'))).toBe(false);
  });
});
