import { it } from 'vitest';
import { formatSpecProblem } from '@asf/api';
import { join } from 'node:path';
import { validateFactory } from './loader.js';
import { formatSpecNotice } from './problems.js';
import { EXAMPLES_DIR, V01_FIXTURE_DIR, readDirFiles } from './testing/tree-files.js';
it('print', () => {
  const out: string[] = [];
  for (const [n, d] of [['v0.1', V01_FIXTURE_DIR], ...['hello-world','multi-app','pack','startup'].map((x) => [x, join(EXAMPLES_DIR, x)])]) {
    const r = validateFactory(readDirFiles(d as string), { commit: 'a'.repeat(40), controlRepo: { owner: 'me', name: 'ctl' } });
    out.push(`=== ${n}`, ...r.problems.map(p => `P [${p.layer}] ${formatSpecProblem(p)}`), ...r.notices.map(p => `N ${formatSpecNotice(p)}`));
    if (r.config) out.push(JSON.stringify(r.config));
  }
  process.stdout.write(out.join('\n') + '\n');
});
