// Command line of the comparison step, as the `code-health` workflow calls it:
//
//   node compare.mjs --base <base sha> --head <head sha> [--repo .] [--biome <bin>] [--jscpd <bin>]
//                    [--timeout-minutes 10]
//
// Prints the summary to stdout and appends it to $GITHUB_STEP_SUMMARY when set. Exit 0 pass,
// 1 fail, 2 bad arguments. The workflow passes the pull request's base and head SHAs; the tools'
// binaries are the ones it installed at pinned versions.
import { appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runRatchet } from './run.js';
import { renderSummary } from './summary.js';

export interface MainIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  env: NodeJS.ProcessEnv;
}

export async function main(argv: readonly string[], io: MainIo): Promise<number> {
  let values: Record<string, string | undefined>;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        repo: { type: 'string' },
        base: { type: 'string' },
        head: { type: 'string' },
        biome: { type: 'string' },
        jscpd: { type: 'string' },
        'timeout-minutes': { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    io.stderr('usage: compare --base <sha> --head <sha> [--repo <dir>] [--biome <bin>] [--jscpd <bin>]\n');
    return 2;
  }
  if (!values.base || !values.head) {
    io.stderr('compare: --base and --head are required\n');
    return 2;
  }
  const minutes = values['timeout-minutes'] === undefined ? 10 : Number(values['timeout-minutes']);
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 120) {
    io.stderr('compare: --timeout-minutes must be 1 to 120\n');
    return 2;
  }
  const r = await runRatchet({
    repo: resolve(values.repo ?? '.'),
    base: values.base,
    head: values.head,
    bins: { biome: values.biome, jscpd: values.jscpd },
    timeoutMs: minutes * 60_000,
  });
  const text = renderSummary(r);
  io.stdout(`${text}\n`);
  const summaryFile = io.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) await appendFile(summaryFile, `${text}\n`);
  return r.verdict === 'green' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    env: process.env,
  }).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.stderr.write('compare: internal error\n');
      process.exitCode = 1;
    },
  );
}
