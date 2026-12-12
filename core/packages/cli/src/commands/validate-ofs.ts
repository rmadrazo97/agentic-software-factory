// `factory validate --ofs-only <dir>` (plan-ofs WP1, docs/ofs/README.md "Two validators"): pure OFS 0.1
// over any OFS tree, with `@asf/ofs` (schemas, the spec's invariants and resolution; no ASF profile).
// `<dir>` is the folder holding factory.yaml. Exit 0 with no error diagnostics, 1 with any, 2 if it
// could not run. Warnings and notices are printed and do not fail the run.
import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { formatDiagnostic, hasErrors, loadOfsTree, nodeTreeFs } from '@asf/ofs';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';

/** The `model:` shorthand's harness type for a pure OFS check (it does not change which trees pass). */
export const OFS_ONLY_DEFAULT_HARNESS = 'claude-code';

export type LoadOfsTree = typeof loadOfsTree;

export async function validateOfsCommand(
  deps: CliDeps,
  path: string | undefined,
  load: LoadOfsTree = loadOfsTree,
): Promise<ExitCode> {
  const root = resolve(deps.cwd, path ?? '.');
  const st = await lstat(root).catch(() => null);
  if (!st?.isDirectory()) throw new CliError(`${root} is not a folder`);

  const { diagnostics } = load(nodeTreeFs(root), {
    strictness: 'ofs',
    defaultHarnessType: OFS_ONLY_DEFAULT_HARNESS,
  });
  for (const d of diagnostics) deps.io.out(line(formatDiagnostic(d)));
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.length - errors;
  if (hasErrors(diagnostics)) {
    deps.io.err(`${root}: not valid OFS 0.1, ${errors} error${errors === 1 ? '' : 's'}`);
    return EXIT.refused;
  }
  deps.io.out(`${root}: valid OFS 0.1 (${warnings} warning${warnings === 1 ? '' : 's'})`);
  return EXIT.ok;
}
