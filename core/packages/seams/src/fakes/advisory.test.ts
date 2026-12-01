import type { DepRow } from '../advisory.js';
import { advisorySourceContract, dependencyScannerContract } from '../contract/advisory.js';
import { FakeAdvisorySource, FakeDependencyScanner } from './advisory.js';

const lodash: DepRow = { ecosystem: 'npm', name: 'lodash', version: '4.17.20', publicRegistry: true };
const clean: DepRow = { ecosystem: 'npm', name: 'left-pad', version: '1.3.0', publicRegistry: true };

advisorySourceContract('FakeAdvisorySource', {
  async make() {
    const src = new FakeAdvisorySource();
    src.setHits(lodash, [
      {
        id: 'GHSA-35jh-r3h4-6jhm',
        aliases: ['CVE-2021-23337'],
        severity: 'high',
        fixed: [{ version: '4.17.21', reviewed: true }],
        malicious: false,
        published: new Date('2021-02-15T00:00:00Z'),
      },
    ]);
    return src;
  },
  vulnerable: lodash,
  clean,
  async takeDown(s) {
    (s as FakeAdvisorySource).down = true;
  },
});

const text = Buffer.from('lockfileVersion: 9.0\n');
dependencyScannerContract('FakeDependencyScanner', {
  async make() {
    const s = new FakeDependencyScanner();
    s.setRows('pnpm-lock.yaml', [lodash, clean]);
    s.setRows('web/pnpm-lock.yaml', [lodash, { ...clean, name: 'evil name\nwith prose' }]);
    return s;
  },
  lockfile: { path: 'pnpm-lock.yaml', ecosystem: 'npm', text },
  rows: [lodash, clean],
  hostile: { lockfile: { path: 'web/pnpm-lock.yaml', ecosystem: 'npm', text }, good: [lodash], rejected: 1 },
  garbage: { path: 'other/uv.lock', ecosystem: 'pip', text: Buffer.from('\u0000') },
});
