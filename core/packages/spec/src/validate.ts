// The `.factory/` loader: parse → schema → resolve → guardrails → subset, then the effective
// configuration. Pure (no I/O beyond the package's own schemas). The service passes the
// FACTORY_FILES read at the protected head; `factory validate` passes the whole `.factory/`
// tree, so local agents, skills and extra policies are refused rather than unseen. A file
// that is never passed cannot loosen anything: whatever would use it fails to resolve.
// v0.3: `factory.lock` is one of the files; the resolve layer checks it against `factory.yaml`
// and `packs.allow` (resolve/packs.ts), and the locked entry is `EffectiveConfig.pack`.
import type { EffectiveConfig, Repo, SpecProblem } from '@asf/api';
import { buildEffectiveConfig } from './effective.js';
import { checkGuardrails } from './guardrails.js';
import type { SpecNotice } from './problems.js';
import { tidy } from './problems.js';
import { resolveTree } from './resolve.js';
import { resolvePacks } from './resolve/packs.js';
import { checkSubset } from './subset.js';
import { readTree } from './tree.js';

export interface ValidationReport {
  /** Empty when the tree is accepted. Sorted by file and line. */
  problems: SpecProblem[];
  /** Inert fields and ignored files: printed, never refusing. */
  notices: SpecNotice[];
  /** Set when accepted and a target (commit, control repo) was given. */
  config: EffectiveConfig | null;
}

export interface ValidationTarget {
  commit: string;
  controlRepo: Repo;
}

/**
 * Runs every layer. Parse and schema problems stop the run (later layers need typed data);
 * resolve, guardrails and subset all run so one pass reports everything they find.
 */
export function validateFactory(
  files: ReadonlyMap<string, Buffer | null>,
  target?: ValidationTarget,
): ValidationReport {
  const read = readTree(files);
  if (read.problems.length > 0) {
    return { problems: tidy(read.problems), notices: tidy(read.notices), config: null };
  }
  const subset = checkSubset(read.tree);
  const packs = resolvePacks(read.tree);
  const problems = tidy([
    ...resolveTree(read.tree),
    ...packs.problems,
    ...checkGuardrails(read.tree),
    ...subset.problems,
  ]);
  const notices = tidy([...read.notices, ...packs.notices, ...subset.notices]);
  const config =
    problems.length === 0 && target
      ? buildEffectiveConfig(read.tree, target.commit, target.controlRepo, packs)
      : null;
  return { problems, notices, config };
}
