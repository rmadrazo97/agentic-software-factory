// inv-ASK-1: the mount holds only `AGENTS.md` and `context/**` at the protected commit, from
// repos the asker can read, minus `dataBoundaries.deny`; never code. Proved on the tar the sandbox
// would receive: every canary is absent, every expected file present, nothing else.
import { Readable } from 'node:stream';
import { readTar } from '@asf/seams';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildMount, MountError, mountSources, mountTar } from './mount.js';
import { ASKER, type AskFixture, askFixture, CANARIES, CONTROL, PAYROLL, SHOP } from './testing/fixture.js';

let fx: AskFixture;
beforeAll(async () => {
  fx = await askFixture();
});
afterAll(async () => {
  await fx.cleanup();
});

async function tarFiles(buf: Buffer): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of await readTar(Readable.from([buf]))) {
    if (e.type === 'file') out.set(e.path, e.content.toString('utf8'));
    else out.set(e.path, `<${e.type}>`);
  }
  return out;
}

function build() {
  return buildMount({
    forge: fx.forge,
    sources: mountSources({ controlRepo: fx.config.controlRepo, apps: fx.config.apps }),
    asker: ASKER,
    deny: fx.config.deny,
  });
}

describe('mountSources', () => {
  it('control first, apps under apps/<name>, the control repo mounted once', () => {
    const s = mountSources({ controlRepo: CONTROL, apps: fx.config.apps });
    expect(s.map((x) => [x.folder, `${x.repo.owner}/${x.repo.name}`, x.needsAccess])).toEqual([
      ['control', 'acme/control', false],
      ['apps/payroll', 'acme/payroll', true],
      ['apps/shop', 'acme/shop', true],
    ]);
  });

  it('a repo named twice (case differs) is mounted once; a bad app name is left out', () => {
    const s = mountSources({
      controlRepo: CONTROL,
      apps: { a: { repo: SHOP }, b: { repo: { owner: 'ACME', name: 'Shop' } }, '../x': { repo: PAYROLL } },
    });
    expect(s.map((x) => x.folder)).toEqual(['control', 'apps/a']);
  });
});

describe('inv-ASK-1: the tar of the mount', () => {
  it('holds exactly the context files of readable repos, at the protected head', async () => {
    const m = await build();
    const files = await tarFiles(await mountTar(m));
    expect([...files.keys()].sort()).toEqual([
      'apps/shop/AGENTS.md',
      'apps/shop/context/data/orders.md',
      'control/AGENTS.md',
      'control/context/decisions/0001-ledger.md',
      'control/context/glossary.md',
      'control/context/system-map.md',
      'control/src/billing/AGENTS.md',
    ]);
    const control = m.repos.find((r) => r.folder === 'control');
    expect(control?.commit).toBe((await fx.fake.defaultBranch(CONTROL)).sha);
  });

  it('holds no canary: no code, denied, forbidden, skill, non-Markdown, hidden, oversize or unreadable-repo text', async () => {
    const all = [...(await tarFiles(await mountTar(await build()))).values()].join('\n');
    for (const [name, canary] of Object.entries(CANARIES)) {
      const marker = canary.split(' ')[0] as string;
      expect(all.includes(marker), name).toBe(false);
    }
  });

  it('counts what it left out, and names no unreadable repo', async () => {
    const m = await build();
    expect(m.unreadable).toBe(1);
    expect(m.excluded).toEqual({ oversize: 1, notUtf8: 0, hiddenText: 1, notBlob: 0 });
    expect(JSON.stringify(m.repos.map((r) => r.folder))).not.toContain('payroll');
  });

  it('an asker granted payroll gets payroll; the same build without the grant does not', async () => {
    fx.forge.allow(PAYROLL, ASKER.id);
    try {
      const files = await tarFiles(await mountTar(await build()));
      expect(files.has('apps/payroll/AGENTS.md')).toBe(true);
    } finally {
      fx.forge.readers.get('acme/payroll')?.delete(ASKER.id);
    }
    expect((await tarFiles(await mountTar(await build()))).has('apps/payroll/AGENTS.md')).toBe(false);
  });

  it('reads the protected branch only: a factory branch with new context is not mounted', async () => {
    await fx.fake.pushAs(CONTROL, 'factory/ASF-9-x', {
      authorId: ASKER.id,
      files: { 'context/draft.md': '# Draft\n\nCANARY-DRAFT an open pull request is not certified.\n' },
    });
    const all = [...(await tarFiles(await mountTar(await build()))).keys()];
    expect(all).not.toContain('control/context/draft.md');
  });

  it('a symlink named AGENTS.md is not followed or mounted', async () => {
    const fake = fx.fake;
    const repo = { owner: 'acme', name: 'links' };
    await fake.addRepo(repo, { 'context/real.md': '# Real\n\nThe real file is fine to quote here.\n' });
    // Plant a symlink blob (mode 120000) through plumbing on the origin.
    const { git, revParse } = await import('@asf/seams');
    const origin = fake.originDir(repo);
    const head = (await revParse(origin, 'refs/heads/main')) as string;
    const target = (
      await git(['hash-object', '-w', '--stdin'], { gitDir: origin, input: '../src/secret.ts' })
    ).stdout.trim();
    const code = (await git(['hash-object', '-w', '--stdin'], { gitDir: origin, input: CANARIES.code })).stdout.trim();
    const baseTree = (await git(['rev-parse', `${head}^{tree}`], { gitDir: origin })).stdout.trim();
    const idx = `${origin}/tmp-index`;
    await git(['read-tree', baseTree], { gitDir: origin, env: { GIT_INDEX_FILE: idx } });
    await git(['update-index', '--add', '--cacheinfo', `120000,${target},AGENTS.md`], {
      gitDir: origin,
      env: { GIT_INDEX_FILE: idx },
    });
    await git(['update-index', '--add', '--cacheinfo', `100644,${code},src/secret.ts`], {
      gitDir: origin,
      env: { GIT_INDEX_FILE: idx },
    });
    const tree = (await git(['write-tree'], { gitDir: origin, env: { GIT_INDEX_FILE: idx } })).stdout.trim();
    const commit = (await git(['commit-tree', tree, '-p', head, '-m', 'link'], { gitDir: origin })).stdout.trim();
    await git(['update-ref', 'refs/heads/main', commit], { gitDir: origin });
    const m = await buildMount({
      forge: fx.forge,
      sources: [{ folder: 'control', repo, needsAccess: false }],
      asker: ASKER,
      deny: [],
    });
    const files = await tarFiles(await mountTar(m));
    expect([...files.keys()]).toEqual(['control/context/real.md']);
    expect(m.excluded.notBlob).toBe(1);
  });
});

describe('ASK-4: forge down means refused', () => {
  it('a failed access check refuses the whole mount', async () => {
    fx.forge.down = 'access';
    try {
      await expect(build()).rejects.toMatchObject({ rule: 'forge-unavailable' });
    } finally {
      fx.forge.down = 'none';
    }
  });

  it('a failed read refuses the whole mount, never a partial one', async () => {
    fx.forge.down = 'reads';
    try {
      const e = await build().catch((x: unknown) => x);
      expect(e).toBeInstanceOf(MountError);
      expect((e as MountError).rule).toBe('forge-unavailable');
    } finally {
      fx.forge.down = 'none';
    }
  });

  it('an access answer that is not exactly true is no access', async () => {
    const forge = Object.assign(Object.create(fx.forge) as typeof fx.forge, {
      canRead: async () => 'yes' as unknown as boolean,
    });
    const m = await buildMount({
      forge,
      sources: mountSources({ controlRepo: CONTROL, apps: { shop: { repo: SHOP } } }),
      asker: ASKER,
      deny: [],
    });
    expect(m.repos.map((r) => r.folder)).toEqual(['control']);
  });
});
