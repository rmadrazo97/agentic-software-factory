// `pnpm --filter @asf/pack-core run build:ofs`: rebuilds every pack's `ofs/` and `x-asf/` from its
// sources (core, security, new-product and visual), then checks the result in a synthetic profile 1
// tree. Prints one line per problem; exit 1 if any. `--check` writes nothing and fails on a stale build.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildOfs, OFS_OUTPUT_DIRS, PACK_BLUEPRINT, staleFiles } from './build.js';
import { checkBuilt } from './check.js';

const checkOnly = process.argv.includes('--check');
const { packs, problems } = buildOfs();
const out = [...problems];
if (problems.length === 0) {
  if (checkOnly) {
    for (const p of packs) out.push(...staleFiles(p));
  } else {
    for (const p of packs) {
      for (const top of OFS_OUTPUT_DIRS) {
        // The output folders are the build's own; the hand-written blueprint fragment stays.
        for (const sub of top === 'ofs' ? ['workers', 'skills', 'stages', 'pack.ofs.yaml'] : ['kit', 'assets']) {
          rmSync(join(p.dir, top, sub), { recursive: true, force: true });
        }
      }
      for (const [rel, text] of p.files) {
        if (rel === PACK_BLUEPRINT) continue;
        mkdirSync(dirname(join(p.dir, rel)), { recursive: true });
        writeFileSync(join(p.dir, rel), text);
      }
    }
  }
  out.push(...checkBuilt(packs));
}
for (const line of out) console.error(line);
if (out.length > 0) {
  console.error(`build:ofs: ${out.length} problem(s)`);
  process.exitCode = 1;
} else {
  console.log(`build:ofs: ok (${packs.map((p) => `${p.name} ${p.files.size} files`).join(', ')})`);
}
