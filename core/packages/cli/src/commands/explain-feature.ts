// AU-20: `factory explain-feature <key> [--open]`. Fetches the item's explainer page from the
// service (`GET /v1/items/<key>/explain`: one trusted viewer with the item's checked explainer and
// the code the service read at the pull request's head embedded as data), writes it to a new
// private temp folder and prints the file's path; `--open` also opens it in the browser. The page
// carries its own hash-pinned CSP in a meta tag, so it keeps it when opened from disk.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApiClient } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';

export async function explainFeatureCommand(
  deps: Pick<CliDeps, 'io' | 'openFile'>,
  client: Pick<ApiClient, 'explainPage'>,
  key: string,
  o: { open?: boolean; dir?: string },
): Promise<ExitCode> {
  if (!client.explainPage) throw new CliError('this CLI cannot fetch explainers');
  const html = await client.explainPage(key);
  const dir = await mkdtemp(join(o.dir ?? tmpdir(), 'asf-explain-'));
  const file = join(dir, `${key}.html`);
  await writeFile(file, html, { mode: 0o600, flag: 'wx' });
  deps.io.out(file);
  if (o.open === true) {
    const opened = deps.openFile ? await deps.openFile(file) : false;
    if (!opened) deps.io.err('factory: could not open a browser; open the file above');
  }
  return EXIT.ok;
}
