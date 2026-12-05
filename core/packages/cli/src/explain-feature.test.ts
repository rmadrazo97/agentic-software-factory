// AU-20: `factory explain-feature <key> [--open]`: the service's page written to a new private temp
// file whose path is printed; `--open` asks the opener; a refusal from the service is the service's.
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { explainFeatureCommand } from './commands/explain-feature.js';
import { EXIT } from './errors.js';

const PAGE = '<!doctype html><html><body>explainer</body></html>';
let dir: string | null = null;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = null;
});
const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      out: (s: string) => out.push(s),
      err: (s: string) => err.push(s),
      prompt: async () => null,
      isInteractive: () => false,
    },
  };
};

describe('factory explain-feature', () => {
  it('writes the page to a private temp file and prints its path', async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-test-'));
    const t = io();
    const asked: string[] = [];
    const code = await explainFeatureCommand(
      { io: t.io },
      {
        explainPage: async (k) => {
          asked.push(k);
          return PAGE;
        },
      },
      'ASF-12',
      { dir },
    );
    expect(code).toBe(EXIT.ok);
    expect(asked).toEqual(['ASF-12']);
    const file = t.out[0] ?? '';
    expect(file.startsWith(join(dir, 'asf-explain-'))).toBe(true);
    expect(file.endsWith('ASF-12.html')).toBe(true);
    expect(await readFile(file, 'utf8')).toBe(PAGE);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('--open asks the opener with that path; says so when nothing could open it', async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-test-'));
    const t = io();
    const opened: string[] = [];
    await explainFeatureCommand(
      {
        io: t.io,
        openFile: async (p) => {
          opened.push(p);
          return true;
        },
      },
      { explainPage: async () => PAGE },
      'ASF-1',
      { open: true, dir },
    );
    expect(opened).toEqual([t.out[0]]);
    expect(t.err).toEqual([]);
    const u = io();
    await explainFeatureCommand({ io: u.io }, { explainPage: async () => PAGE }, 'ASF-2', { open: true, dir });
    expect(u.err.join('\n')).toContain('could not open a browser');
  });

  it('the service’s refusal (no explainer, pack not pinned) reaches the person as is; nothing is written', async () => {
    const t = io();
    await expect(
      explainFeatureCommand(
        { io: t.io },
        {
          explainPage: async () => {
            throw new ApiError('not-found', 'no explainer for this item', 'unknown-visual', 404);
          },
        },
        'ASF-3',
        {},
      ),
    ).rejects.toMatchObject({ code: 'not-found' });
    expect(t.out).toEqual([]);
  });
});
