// plan-ofs §8.3, WP4: where a pack's built output lands in `.factory/`.
import { describe, expect, it } from 'vitest';
import { vendoredPath, vendorPack } from './vendor.js';

describe('plan-ofs §8.3: pack output → vendored paths', () => {
  it('maps ofs/, the blueprint fragment, the kit and the assets; never the manifest or the sources', () => {
    const cases: [string, string | null][] = [
      ['ofs/workers/implement/worker.md', 'workers/implement/worker.md'],
      ['ofs/workers/spec/skills/core-kit-spec/SKILL.md', 'workers/spec/skills/core-kit-spec/SKILL.md'],
      ['ofs/skills/core-raise/SKILL.md', 'skills/core-raise/SKILL.md'],
      ['ofs/stages/build.md', 'stages/build.md'],
      ['ofs/blueprint.yaml', 'x-asf/packs/core/blueprint.yaml'],
      ['x-asf/kit/stdin.yaml', 'x-asf/kit/stdin.yaml'],
      ['x-asf/assets/onboard-scripts/detect', 'x-asf/packs/core/assets/onboard-scripts/detect'],
      ['x-asf/assets/templates/ci/a.yml', 'x-asf/packs/core/assets/templates/ci/a.yml'],
      ['ofs/pack.ofs.yaml', null],
      ['pack.yaml', null],
      ['agents/implementer.md', null],
      ['kit/run.md', null],
      ['x-asf/kit/nested/x', null],
      ['x-asf/other', null],
      ['ofs/', null],
    ];
    for (const [from, to] of cases) expect(vendoredPath('core', from), from).toBe(to);
    expect(vendoredPath('security', 'ofs/blueprint.yaml')).toBe('x-asf/packs/security/blueprint.yaml');
  });

  it('vendorPack keeps only the vendored files, sorted, under their new paths', () => {
    const files = new Map([
      ['pack.yaml', 'a'],
      ['./ofs/stages/fix.md', 'b'],
      ['ofs/pack.ofs.yaml', 'c'],
      ['ofs/blueprint.yaml', 'd'],
    ]);
    expect([...vendorPack('core', files)]).toEqual([
      ['stages/fix.md', 'b'],
      ['x-asf/packs/core/blueprint.yaml', 'd'],
    ]);
  });
});
