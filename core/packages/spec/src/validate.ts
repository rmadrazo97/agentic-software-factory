// The `.factory/` loader: parse → schema → resolve → guardrails → subset, then the effective
// configuration. Pure (no I/O beyond the package's own schemas). The service passes the
// FACTORY_FILES read at the protected head; `factory validate` passes the whole `.factory/`
// tree, so local agents, skills and extra policies are refused rather than unseen. A file
// that is never passed cannot loosen anything: whatever would use it fails to resolve.
// v0.3: `factory.lock` is one of the files; the resolve layer checks it against `factory.yaml`
// and `packs.allow` (resolve/packs.ts), and the locked entry is `EffectiveConfig.pack`.
import type { EffectiveConfig, PolicySpec, Repo, SpecProblem } from '@asf/api';
// Issue 14: an add-on pack skill needs its pack on.
import { checkAddOnSkillPins } from './app-skills.js';
import { packPolicyRefs } from './combine.js';
import { buildEffectiveConfig } from './effective.js';
import { checkGuardrails } from './guardrails.js';
import type { SpecNotice } from './problems.js';
import { notice, problem, tidy } from './problems.js';
import { resolvePacks } from './resolve/packs.js';
import { resolveTree } from './resolve.js';
import { checkSubset } from './subset.js';
import type { Tree } from './tree.js';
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

export interface ValidationOptions {
  /**
   * The loaded core pack's policies by name (`loadPack`). Given: each listed `core:<name>` must be
   * one of them, and they combine with the local policies under the floor rule (they only tighten).
   */
  packPolicies?: ReadonlyMap<string, PolicySpec>;
  /**
   * With no `packPolicies`, refuse a listed pack policy instead of noting it unchecked. The
   * service sets this: a pack policy it has not loaded must never be silently skipped.
   */
  requirePackPolicies?: boolean;
  /**
   * v0.4 (`explain`): the listed pack policies, already looked up by the caller (an unnamed list,
   * `ExplainOptions.packPolicies`). Used only when `packPolicies` is absent and the tree lists at
   * least one `core:<name>`; the names are then not checked here (the caller fetched them).
   */
  packPolicySpecs?: readonly PolicySpec[];
  /**
   * v0.5: the loaded core pack's implementer `spec.tools` (`PackAgent.tools`), which becomes
   * `lane.agentTools`. Absent: the pack is not loaded and `lane.agentTools` is left out (none).
   */
  packAgentTools?: readonly string[];
}

/** The listed pack policies, looked up; a missing one is a problem (fail closed). */
function lookUpPackPolicies(
  tree: Tree,
  options: ValidationOptions,
): { specs: PolicySpec[]; problems: SpecProblem[]; notices: SpecNotice[] } {
  const refs = packPolicyRefs(tree);
  const out = { specs: [] as PolicySpec[], problems: [] as SpecProblem[], notices: [] as SpecNotice[] };
  const file = tree.factory?.path ?? '.factory/factory.yaml';
  if (!options.packPolicies && options.packPolicySpecs && refs.length > 0) {
    out.specs.push(...options.packPolicySpecs);
    return out;
  }
  for (const ref of refs) {
    const spec = options.packPolicies?.get(ref.name);
    if (spec) {
      out.specs.push(spec);
    } else if (options.packPolicies || options.requirePackPolicies) {
      out.problems.push(
        problem(
          'resolve',
          options.packPolicies ? 'resolve.ref-dangling' : 'resolve.pack-policy-unloaded',
          file,
          ref.line,
          options.packPolicies
            ? `the core pack has no policy core:${ref.name}`
            : `pack policy core:${ref.name} is applied only with the loaded pack`,
          options.packPolicies
            ? 'Remove it or name a policy the pack ships.'
            : 'Apply the configuration with its pack.',
        ),
      );
    } else {
      out.notices.push(
        notice(file, ref.line, 'pack-policy-unchecked', `core:${ref.name} is checked when the pack is fetched`),
      );
    }
  }
  return out;
}

/**
 * Runs every layer. Parse and schema problems stop the run (later layers need typed data);
 * resolve, guardrails and subset all run so one pass reports everything they find.
 */
export function validateFactory(
  files: ReadonlyMap<string, Buffer | null>,
  target?: ValidationTarget,
  options: ValidationOptions = {},
): ValidationReport {
  const read = readTree(files);
  if (read.problems.length > 0) {
    return { problems: tidy(read.problems), notices: tidy(read.notices), config: null };
  }
  const subset = checkSubset(read.tree);
  const packPolicies = lookUpPackPolicies(read.tree, options);
  const packs = resolvePacks(read.tree, packPolicies.specs);
  const problems = tidy([
    ...resolveTree(read.tree),
    ...packPolicies.problems,
    ...packs.problems,
    ...checkGuardrails(read.tree, packPolicies.specs),
    ...subset.problems,
    // Issue 14: a listed add-on pack skill needs its pack on (when no pin problem says why already).
    ...(packs.problems.length === 0 ? checkAddOnSkillPins(read.tree, packs) : []),
  ]);
  const notices = tidy([...read.notices, ...packPolicies.notices, ...packs.notices, ...subset.notices]);
  const config =
    // A pack repo validates (factory validate) but has no effective configuration.
    problems.length === 0 && target && read.tree.mode === 'factory'
      ? buildEffectiveConfig(read.tree, target.commit, target.controlRepo, {
          ...packs,
          policies: packPolicies.specs,
          ...(options.packAgentTools ? { agentTools: options.packAgentTools } : {}),
        })
      : null;
  return { problems, notices, config };
}
