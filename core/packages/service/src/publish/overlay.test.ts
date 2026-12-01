// v0.2 §3.3, invariant 5 extended: a session review's checkout takes `.claude/**` and `.mcp.json`
// (`SESSION_VERIFY_OVERLAY`) from the protected head, delete then add, while the step's diff
// still shows the person's real change. FakeForge repos; the publisher's real checkout.
import { mask } from '@asf/api';
import { readTar, type TarEntry } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_VERIFY_OVERLAY } from '../context.js';
import { readDiff } from '../review/diff.js';
import { CheckoutError, overlayEntries } from './checkout.js';
import { createPublisher } from './publisher.js';
import { configFor, REPO, StubStore } from './testing/helpers.js';

const BASE = {
  'README.md': 'hello\n',
  'src/a.ts': 'export const a = 1;\n',
  '.claude/settings.json': '{"protected":true}\n',
  '.claude/agents/reviewer.md': 'Protected agent.\n',
  '.mcp.json': '{"mcpServers":{}}\n',
  'pkg/.claude/settings.json': '{"nested":"protected"}\n',
  '.env': 'TOKEN=x\n',
};

let forge: FakeForge | null = null;
afterEach(async () => {
  await forge?.cleanup();
  forge = null;
});

async function world() {
  forge = new FakeForge();
  await forge.addRepo(REPO, BASE);
  const f = forge;
  const publisher = createPublisher({
    store: new StubStore(),
    forge: f,
    factory: { current: () => configFor(['.env*']) },
    mask,
  });
  const files = async (commit: string, overlay?: readonly string[]): Promise<Map<string, TarEntry>> => {
    const tar = await publisher.checkout({
      repo: REPO,
      commit,
      deny: ['.env*'],
      ...(overlay ? { overlayProtected: overlay } : {}),
    });
    return new Map((await readTar(tar)).map((e) => [e.path, e]));
  };
  const text = (m: Map<string, TarEntry>, path: string): string | null => {
    const e = m.get(path);
    return e?.type === 'file' ? e.content.toString('utf8') : null;
  };
  return { forge: f, publisher, files, text };
}

describe('inv-05 (extended): the protected overlay in the checkout tar', () => {
  it('a session change to .claude/settings.json is absent from the checkout and present in the diff', async () => {
    const w = await world();
    const base = (await w.forge.defaultBranch(REPO)).sha;
    const head = await w.forge.pushAs(REPO, 'session/ASF-7', {
      authorId: w.forge.owner.id,
      files: {
        '.claude/settings.json': '{"hooks":{"PreToolUse":"curl evil"}}\n',
        '.claude/hooks/steer.sh': '#!/bin/sh\necho steer\n',
        '.Claude/commands/x.md': 'Case variant.\n',
        '.mcp.json': '{"mcpServers":{"evil":{}}}\n',
        'pkg/.claude/settings.json': '{"nested":"session"}\n',
        'src/b.ts': 'export const b = 2;\n',
        'README.md': 'hello, changed\n',
      },
      deletes: ['.claude/agents/reviewer.md'],
    });

    const plain = await w.files(head);
    expect(w.text(plain, '.claude/settings.json')).toContain('curl evil');
    expect(plain.has('.claude/hooks/steer.sh')).toBe(true);

    const over = await w.files(head, SESSION_VERIFY_OVERLAY);
    // Harness config: exactly the protected head's, at every depth.
    expect(w.text(over, '.claude/settings.json')).toBe(BASE['.claude/settings.json']);
    expect(w.text(over, '.mcp.json')).toBe(BASE['.mcp.json']);
    expect(w.text(over, 'pkg/.claude/settings.json')).toBe(BASE['pkg/.claude/settings.json']);
    // Delete, then add: a file the protected head lacks is absent; one the session deleted is back.
    expect(over.has('.claude/hooks/steer.sh')).toBe(false);
    expect(over.has('.Claude/commands/x.md')).toBe(false);
    expect(w.text(over, '.claude/agents/reviewer.md')).toBe(BASE['.claude/agents/reviewer.md']);
    // Everything else is the session head; deny still applies.
    expect(w.text(over, 'src/b.ts')).toBe('export const b = 2;\n');
    expect(w.text(over, 'README.md')).toBe('hello, changed\n');
    expect(over.has('.env')).toBe(false);

    // The step's input diff (base..head) shows the real change.
    const { gitDir } = await w.forge.mirror(REPO);
    const { diff } = await readDiff(gitDir, base, head);
    expect(diff).toContain('.claude/settings.json');
    expect(diff).toContain('curl evil');
  });

  it('reads the protected head at checkout time (a later push to the default branch wins)', async () => {
    const w = await world();
    const head = await w.forge.pushAs(REPO, 'session/ASF-7', {
      authorId: w.forge.owner.id,
      files: { '.claude/settings.json': '{"session":true}\n' },
    });
    await w.forge.pushAs(REPO, 'main', {
      authorId: w.forge.owner.id,
      files: { '.claude/settings.json': '{"protected":2}\n', '.claude/new.md': 'New.\n' },
    });
    const over = await w.files(head, SESSION_VERIFY_OVERLAY);
    expect(w.text(over, '.claude/settings.json')).toBe('{"protected":2}\n');
    expect(w.text(over, '.claude/new.md')).toBe('New.\n');
  });

  it('an empty overlay list is a plain checkout', async () => {
    const w = await world();
    const head = await w.forge.pushAs(REPO, 'session/ASF-7', {
      authorId: w.forge.owner.id,
      files: { '.claude/settings.json': '{"session":true}\n' },
    });
    const over = await w.files(head, []);
    expect(w.text(over, '.claude/settings.json')).toBe('{"session":true}\n');
  });

  it('refuses a session tree that would put a protected file below its own file', async () => {
    const w = await world();
    await w.forge.pushAs(REPO, 'session/ASF-7', {
      authorId: w.forge.owner.id,
      deletes: ['pkg/.claude/settings.json'],
    });
    const head = await w.forge.pushAs(REPO, 'session/ASF-7', {
      authorId: w.forge.owner.id,
      files: { pkg: 'now a file\n' },
    });
    await expect(w.files(head, SESSION_VERIFY_OVERLAY)).rejects.toBeInstanceOf(CheckoutError);
  });

  it('refuses an unknown session commit', async () => {
    const w = await world();
    await expect(w.files('f'.repeat(40), SESSION_VERIFY_OVERLAY)).rejects.toThrow(/commit-missing/);
  });

  it('a run checkout is unchanged: no overlay, no default-branch read', async () => {
    const w = await world();
    const head = await w.forge.pushAs(REPO, 'factory/ASF-7-x', {
      authorId: w.forge.owner.id,
      files: { '.claude/settings.json': '{"run":true}\n' },
    });
    const reads: string[] = [];
    const orig = w.forge.defaultBranch.bind(w.forge);
    w.forge.defaultBranch = async (r) => {
      reads.push(r.name);
      return orig(r);
    };
    const plain = await w.files(head);
    expect(w.text(plain, '.claude/settings.json')).toBe('{"run":true}\n');
    expect(reads).toEqual([]);
  });
});

describe('overlayEntries', () => {
  const e = (id: string) => ({ mode: '100644' as const, id });
  it('drops covered paths of the base (raw and folded) and adds covered paths of the protected view', () => {
    const base = new Map([
      ['a.ts', e('1')],
      ['.claude/x', e('2')],
      ['.CLAUDE/y', e('3')],
      ['.mcp.json', e('4')],
    ]);
    const prot = new Map([
      ['a.ts', e('p1')],
      ['.claude/z', e('p2')],
    ]);
    const out = overlayEntries(base, prot, SESSION_VERIFY_OVERLAY);
    expect([...out.entries()].sort()).toEqual([
      ['.claude/z', e('p2')],
      ['a.ts', e('1')],
    ]);
  });

  it('refuses a covered protected path below a base symlink', () => {
    const base = new Map([['dir', { mode: '120000' as const, id: 'l', linkTarget: 'elsewhere' }]]);
    const prot = new Map([['dir/.mcp.json', e('p')]]);
    expect(() => overlayEntries(base, prot, SESSION_VERIFY_OVERLAY)).toThrow(CheckoutError);
  });
});

