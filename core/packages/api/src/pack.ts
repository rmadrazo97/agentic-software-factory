// The `CorePack` type (C7). v0.1 and v0.2: built in (`@asf/pack-core`, read through
// `ServiceContext.pack`). v0.3 (plan-v0.3 §3.5): core is a pinned pack. Apply fetches it at the
// locked commit, hashes its tree, and `loadPack` (spec, V3-2) builds this value from its files
// only: it never imports, builds or executes anything from the fetched tree. All text is fixed:
// none of it ever holds request, brief or repo text.
import type { PolicySpec } from './policy.js';
import type { StepKind } from './steps.js';

export interface PackAgent {
  /** `core:implementer`. */
  readonly name: string;
  /** The role card body: at most 40 lines, names no model, harness or vendor (pack lint). */
  readonly card: string;
  /**
   * v0.5 §4: the Agent's `spec.tools` as `loadPack` read it. Only `RAISE_TOOL` is admitted (any
   * other name stays refused by the subset table, V5-2). Absent: none. The effective list is
   * `EffectiveLane.agentTools`; a pack can only shrink it (inv-25).
   */
  readonly tools?: readonly string[];
}

export interface PackSkill {
  /** `core:triage`, `core:verify`, (v0.3) `core:interview`, `core:spec`, `core:onboard`, (v0.5) `core:raise`. */
  readonly name: string;
  readonly body: string;
}

/** A fixed file the pack ships for a step (v0.3: the `onboard` scripts), copied beside the worktree. */
export interface PackFile {
  /** Relative to the pack's `skills/onboard/scripts/` folder, e.g. `detect`. `/` separators, no `..`. */
  readonly pathRel: string;
  readonly content: string;
}

/** Where a loaded pack came from (v0.3 §3.5): the locked commit and its tree hash (`sha256:<hex>`). */
export interface PackOrigin {
  readonly commit: string;
  readonly contentHash: string;
}

export interface CorePack {
  readonly name: 'core';
  /** The pack's version, e.g. `0.1.0`. */
  readonly version: string;
  /** v0.8 3.6: `sre`, the maintenance lane's card (`agents/sre.md`); optional until every pinned pack ships it. */
  readonly agents: { readonly implementer: PackAgent; readonly sre?: PackAgent };
  /**
   * v0.3 adds `interview` and `spec` (the `spec` step's kit, §3.1) and `onboard` (§3.4).
   */
  readonly skills: {
    readonly triage: PackSkill;
    readonly verify: PackSkill;
    readonly interview: PackSkill;
    readonly spec: PackSkill;
    readonly onboard: PackSkill;
    /**
     * v0.5 §4 (V5-10): the `raise` skill, carried in the build and fix kit text when the run may
     * raise. Optional until the pack ships it: a pack without it simply has no skill to load. The
     * caps hold with no skill loaded (inv-39); the tool itself is gated by `tools`, never by this.
     */
    readonly raise?: PackSkill;
  };
  /**
   * The fixed system-prompt text per step kind, passed as `kitText` to `Harness.launch` and
   * written to the `--append-system-prompt-file`. Build and fix carry the role card plus the kit
   * rules (the brief arrives only from `get_step_input`); triage and verify carry their skill;
   * (v0.3) spec carries `interview` and `spec`, onboard carries `onboard`.
   */
  readonly kitText: Readonly<Record<StepKind, string>>;
  /** The fixed stdin sentence per step kind (triage's stdin is `triageStdin(maskedRequest)`). */
  readonly stdin: Readonly<Record<Exclude<StepKind, 'triage'>, string>>;
  /**
   * Frames the masked request text as data for triage's stdin. Must return text that contains
   * the request verbatim and nothing derived from it. v0.3: `loadPack` builds it from the text
   * file `PACK_TRIAGE_STDIN_FILE`, which must hold `TRIAGE_STDIN_PLACEHOLDER` exactly once (the
   * load is refused otherwise); the function replaces it, never evaluating pack code.
   */
  triageStdin(maskedRequest: string): string;
  /** Kit start text for `factory start` sessions (`--append-system-prompt-file`). */
  readonly sessionKitText: string;
  /**
   * v0.3 §3.4 step 3: the `onboard` skill's fixed scripts (`detect`, `baseline`, `secret-scan`,
   * `level`), copied beside the worktree of an `onboard` step (`RunStepRequest.kitFiles`). Data
   * for the sandbox only: the service never runs them.
   */
  readonly onboardScripts: readonly PackFile[];
  /**
   * v0.3: the locked commit and tree hash this pack was loaded from. Null only for a pack read
   * from a local folder (`@asf/pack-core`'s test fixture): the service runs no step with it.
   */
  readonly source: PackOrigin | null;
  /**
   * v0.3 §3.5 (request V3-2): the pack's policies by name (`policies/<name>.yaml`), already
   * schema- and subset-checked by `loadPack`. YAML data only: apply hands them to the combine
   * (`spec.policies: [core:<name>]`), where a pack policy can only tighten (invariant 25). Absent
   * or empty: the pack ships none (core ships none, §13 call 6); a listed `core:<name>` it lacks
   * is refused by the spec, never skipped.
   */
  readonly policies?: Readonly<Record<string, PolicySpec>>;
}

/**
 * v0.3 §3.5: the only files `loadPack` reads from a fetched pack tree. `policies/` (request V3-2)
 * holds YAML policy data for the combine, read as text like the rest: never executed.
 */
export const PACK_READ_PATHS = ['pack.yaml', 'agents/', 'skills/', 'kit/', 'policies/'] as const;
/** v0.3 §3.5: the triage stdin template inside a pack. */
export const PACK_TRIAGE_STDIN_FILE = 'kit/triage-stdin.txt';
/** v0.3 §3.5: the one placeholder `PACK_TRIAGE_STDIN_FILE` holds; the masked request replaces it. */
export const TRIAGE_STDIN_PLACEHOLDER = '{{request}}';
/** v0.3 §3.4: where the `onboard` skill's fixed scripts live inside a pack. */
export const PACK_ONBOARD_SCRIPTS_DIR = 'skills/onboard/scripts/';

/**
 * One `factory.lock` entry (spec "Lockfile"; v0.3 §3.5), as the resolve layer reads it at the
 * protected head: the pack's alias (`core`), its git URL (must pass `packs.allow`), the tag in
 * `factory.yaml`, the commit that tag pointed to, and the tree hash `sha256:<hex>`.
 */
export interface LockedPack {
  readonly alias: 'core';
  readonly git: string;
  readonly ref: string;
  readonly commit: string;
  readonly contentHash: string;
}

/** `factory.lock` (`lockVersion: 1`), one entry per pack; v0.3 knows `core` only. */
export interface FactoryLock {
  readonly lockVersion: 1;
  readonly packs: { readonly core: LockedPack };
}

/** One entry of a pack's tree for `SpecApi.treeHash` (v0.3 §3.5): `git ls-tree -r` fields. */
export interface PackTreeEntry {
  /** git's mode, e.g. `100644`. */
  readonly mode: string;
  readonly path: string;
  readonly blobSha: string;
}

/**
 * Why a pack was not applied (v0.3 §3.5; `PackSource.load` throws `PackRefused`, logged as
 * `pack.refused`). `not-allowed`: the URL fails `packs.allow`; `fetch`: the commit could not be
 * fetched; `hash`: the tree hash differs from the lock; `invalid`: `loadPack` refused the files.
 */
export const PACK_REFUSALS = ['not-allowed', 'fetch', 'hash', 'invalid'] as const;
export type PackRefusal = (typeof PACK_REFUSALS)[number];
