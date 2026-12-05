// AU-20: the `visual:explain` skill as the shipped pack carries it: a portable Agent Skill whose
// output contract names the field, the file, the limits and the refused constructs, whose own
// example passes the service's checks; attachable through `apps.<app>.skills` only while the pack
// is pinned (as AU-19's skills).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATTACHABLE_VISUAL_SKILLS, explainProblem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { loadAddOnPack } from './addon.js';

const ROOT = fileURLToPath(new URL('../../../../../packs/visual/', import.meta.url));
function packFiles(): Map<string, Buffer | null> {
  const out = new Map<string, Buffer | null>();
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(ROOT, p).split('\\').join('/'), readFileSync(p));
    }
  };
  walk(ROOT);
  return out;
}

describe('the explain skill', () => {
  const pack = loadAddOnPack('visual', { files: packFiles() });
  const body = pack.skills.explain?.body ?? '';

  it('loads as `visual:explain` and is attachable', () => {
    expect(pack.skills.explain?.name).toBe('visual:explain');
    expect(ATTACHABLE_VISUAL_SKILLS).toContain('explain');
  });

  it('states its output contract: field, file, shape, limits and refusals', () => {
    expect(body).toContain('## Output contract');
    for (const s of [
      '`explain` field',
      '`explain.json`',
      '"version": 1',
      '80 boxes and 5 levels',
      'label 40',
      'explain 600',
      'detail 1200',
      '64 KB',
      'HTML',
      'Markdown links',
      '`@name`',
      'refs before the change is built',
      'refs to a file the change does not touch',
      '200 lines',
    ]) {
      expect(body, s).toContain(s);
    }
    for (const k of ['block', 'step', 'join', 'io', 'store', 'external']) expect(body).toContain(`\`${k}\``);
  });

  it('its own example passes the service’s checks (a planned design: no refs)', () => {
    const example = /```json\n([\s\S]*?)\n```/.exec(body)?.[1] ?? '';
    expect(example.length).toBeGreaterThan(200);
    expect(explainProblem(JSON.parse(example), { prFiles: null })).toBeNull();
  });

  it('asks for data only: it never asks the agent to copy code', () => {
    expect(body).toMatch(/never copy code/i);
    expect(body).not.toMatch(/<script|<html/i);
  });
});
