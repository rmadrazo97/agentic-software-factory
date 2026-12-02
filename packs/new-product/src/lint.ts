// `pnpm --filter @asf/pack-new-product lint:pack`: prints `file:line rule message` per problem; exit 1 if any.
import { lintPack } from './check.js';
import { formatPackProblem } from './problems.js';
import { PACK_ROOT } from './root.js';

const problems = lintPack(process.argv[2] ?? PACK_ROOT);
for (const p of problems) console.error(formatPackProblem(p));
if (problems.length > 0) {
  console.error(`pack lint: ${problems.length} problem(s)`);
  process.exitCode = 1;
} else {
  console.log('pack lint: ok');
}
