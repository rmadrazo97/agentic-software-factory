// The `CorePack` type (C7). v0.1 and v0.2: built in (`@asf/pack-core`, read through
// `ServiceContext.pack`). v0.3 (plan-v0.3 §3.5): core is a pinned pack. Apply fetches it at the
// locked commit, hashes its tree, and `loadPack` (spec, V3-2) builds this value from its files
// only: it never imports, builds or executes anything from the fetched tree. All text is fixed:
// none of it ever holds request, brief or repo text.
import { z } from 'zod';
import type { PolicySpec } from './policy.js';
import type { StepKind, V08StepKind } from './steps.js';

/**
 * v0.8 agentic defence (VS-2): the step kinds whose kit text and stdin sentence a pinned core pack
 * may lack (`scan`). A pack that ships one ships both; a pack that ships neither still loads. The
 * v1.x kinds (`ask`, `context-review`) have no core kit text at all until their module's pack text
 * lands (wiring): a launch of either is refused (`preflight: no-kit-text`).
 */
export type OptionalKitStepKind = Extract<StepKind, 'scan' | 'ask'>;
/** The step kinds a core pack composes kit text for: v0.8's six and `OptionalKitStepKind`. */
export type PackKitStepKind = V08StepKind | OptionalKitStepKind;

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
  readonly agents: {
    readonly implementer: PackAgent;
    readonly sre?: PackAgent;
    /**
     * v1.x ASK (wave 1): `core:answer`, the `ask` step's card (`agents/answer.md`). Optional: absent,
     * `ask` stays off whatever the deployment says (the design's own off switch).
     */
    readonly answer?: PackAgent;
  };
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
    /** v1.x ASK (wave 1): `core:answer`, the `ask` step's skill. Optional, as its agent. */
    readonly answer?: PackSkill;
    /**
     * v1.x CMP (wave 1, the skill half): `core:migrate`, a cleanup campaign's sweep. Optional; in no
     * v0.8 step's kit text (a lane attaches it with CMP's scans, wave 2).
     */
    readonly migrate?: PackSkill;
    /**
     * Autonomy AU-4: `core:review`, the review agent's skill (its kit is `autonomy.review`). Optional:
     * listed here so an app can attach it (AU-8's `skillsFor`); a pack without it has none.
     */
    readonly review?: PackSkill;
  };
  /**
   * The fixed system-prompt text per step kind, passed as `kitText` to `Harness.launch` and
   * written to the `--append-system-prompt-file`. Build and fix carry the role card plus the kit
   * rules (the brief arrives only from `get_step_input`); triage and verify carry their skill;
   * (v0.3) spec carries `interview` and `spec`, onboard carries `onboard`.
   * v0.8 agentic defence (VS-2): every v0.8 kind is required; `scan` (`OptionalKitStepKind`) is
   * set only when the pinned pack ships `kit/scan.md` and its stdin sentence, so a lock pinning an
   * older core tag still loads. Absent, a launch of that kind is refused (fail closed). The core
   * text of `scan` is the read-only rules only: the lane's add-on agent card and skill are appended
   * at launch (`@asf/spec` `addOnKitText`).
   */
  readonly kitText: Readonly<Record<V08StepKind, string> & Partial<Record<OptionalKitStepKind, string>>>;
  /**
   * The fixed stdin sentence per step kind (triage's stdin is `triageStdin(maskedRequest)`).
   * v0.8 agentic defence: `scan`'s is set exactly when its kit text is.
   */
  readonly stdin: Readonly<
    Record<Exclude<V08StepKind, 'triage'>, string> & Partial<Record<OptionalKitStepKind, string>>
  >;
  /**
   * Frames the masked request text as data for triage's stdin. Must return text that contains
   * the request verbatim and nothing derived from it. v0.3: `loadPack` builds it from the text
   * file `PACK_TRIAGE_STDIN_FILE`, which must hold `TRIAGE_STDIN_PLACEHOLDER` exactly once (the
   * load is refused otherwise); the function replaces it, never evaluating pack code.
   *
   * `notes`: the app's notes, already framed as data by the service. With a place for them
   * (`triageNotes`) they go there verbatim, before the request; with no notes the template's line for
   * them is gone. Without a place they are ignored. Neither text is ever searched for a placeholder.
   */
  triageStdin(maskedRequest: string, notes?: string): string;
  /**
   * The template has a place for notes (`TRIAGE_NOTES_PLACEHOLDER`). Absent: it has none, so there is
   * no use in reading any.
   */
  readonly triageNotes?: true;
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
  // ---- autonomy AU-4, AU-6 ----
  /**
   * Autonomy text a pinned pack may ship; absent parts switch nothing on. Kept out of `kitText` and
   * `stdin` (keyed by step kind), so the v0.8 kinds' text is byte-for-byte as before.
   * - `review` (AU-4): the review agent's kit text (`run` then `core:review`). It runs as a
   *   read-only step of the verify kind, with verify's stdin sentence. Absent: no review agent
   *   starts whatever the Policy says (the step is refused `no-kit-text`; the owner reviews).
   * - `checksRule` (AU-6): `kit/checks.md`, appended to every build and fix step's kit text.
   */
  readonly autonomy?: { readonly review?: { readonly kitText: string }; readonly checksRule?: string };
  // ---- end AU-4, AU-6 ----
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
/**
 * The place for the app's notes in `PACK_TRIAGE_STDIN_FILE`: optional, at most once, alone on a line
 * of its own before the request's marker line.
 */
export const TRIAGE_NOTES_PLACEHOLDER = '{{notes}}';
/** v0.3 §3.4: where the `onboard` skill's fixed scripts live inside a pack. */
export const PACK_ONBOARD_SCRIPTS_DIR = 'skills/onboard/scripts/';

/**
 * v0.8 agentic defence (ported from v1.x D5, `security` only): the add-on packs a lock may pin
 * beside `core`. Each is off until the lock (human-merged) has its own entry; none can add
 * policies, triggers, routes, hooks, schedules, lanes or models (`loadAddOnPack` refuses them: X3).
 * v1.x (V1x contracts design D5) adds `new-product`; NPR placement is an owner call: folding it into
 * `core` deletes its entry.
 */
export const ADD_ON_PACKS = [
  'security',
  'new-product',
  // AU-19: the `visual` pack (Mermaid and HTML visuals of `triage` and `spec` steps), off unless pinned.
  'visual',
] as const;
/** v0.8 agentic defence: the security add-on's alias (log and script triage, VS-2). */
export const SECURITY_PACK_ALIAS = 'security' as const satisfies (typeof ADD_ON_PACKS)[number];
export type AddOnPack = (typeof ADD_ON_PACKS)[number];
export function isAddOnPack(alias: string): alias is AddOnPack {
  return (ADD_ON_PACKS as readonly string[]).includes(alias);
}

// ---- AU-11: a pack pinned from a folder of its repository ----
/**
 * A pack's `path` (factory.yaml `packs.<alias>.path`, the lock's `path`): relative segments of
 * letters, digits, `.`, `_`, `-`, none starting with `.` (so no `.`, `..` or hidden folder).
 */
export const PACK_PATH_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
export function isPackPath(p: string): boolean {
  return p.length <= 200 && PACK_PATH_RE.test(p);
}
// ---- end AU-11 ----

/**
 * v1.x D5: one lock entry as `lock.schema.json`'s `lockedPack` (spec) has it, for readers that
 * check a pin without the spec layer (an add-on pack's own switch): an HTTPS git URL, a tag
 * `vX.Y.Z` or a full commit as `ref`, the resolved commit and the tree hash. Strict.
 */
export const LockedPackEntrySchema = z
  .object({
    git: z.string().regex(/^https:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/),
    ref: z.string().regex(/^(v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)|[0-9a-f]{40})$/),
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    // AU-11: the pack's folder inside the repository (absent: the root).
    path: z.string().regex(PACK_PATH_RE).max(200).optional(),
  })
  .strict();

/**
 * v1.x D5: what an add-on pack's switch reads of `factory.lock`: its own alias's entry, unchecked
 * until it parses (`LockedPackEntrySchema`). An own key is the only switch (X3).
 */
export interface AddOnLockLike {
  readonly packs?: { readonly [K in 'core' | AddOnPack]?: unknown } | null;
}

/** v1.x D5: the only files `loadAddOnPack` reads from a pinned add-on pack's tree. */
export const ADD_ON_PACK_READ_PATHS = ['pack.yaml', 'agents/', 'skills/'] as const;
/** v1.x D5: keys an add-on pack's files may not hold anywhere (X3: a pack switches nothing on). */
export const ADD_ON_PACK_REFUSED_KEYS = ['triggers', 'routes', 'hooks', 'schedules', 'lanes', 'model'] as const;

/**
 * v1.x D5: a pinned add-on pack as `loadAddOnPack` reads it: text only, agents and skills named
 * `<alias>:<name>`, each agent's tools narrowed to `raise`. Never executed, never a policy.
 */
export interface AddOnPackContents {
  readonly alias: AddOnPack;
  readonly version: string;
  readonly agents: Readonly<Record<string, PackAgent>>;
  readonly skills: Readonly<Record<string, PackSkill>>;
  readonly source: PackOrigin | null;
}

/**
 * One `factory.lock` entry (spec "Lockfile"; v0.3 §3.5), as the resolve layer reads it at the
 * protected head: the pack's alias (`core`, or an `ADD_ON_PACKS` alias), its git URL (must pass
 * `packs.allow`), the tag in `factory.yaml`, the commit that tag pointed to, and the tree hash
 * `sha256:<hex>`. `A` defaults to `core`: every v0.x reader of the lock reads the core entry.
 */
export interface LockedPack<A extends 'core' | AddOnPack = 'core'> {
  readonly alias: A;
  readonly git: string;
  readonly ref: string;
  readonly commit: string;
  readonly contentHash: string;
  /**
   * AU-11: the pack's folder inside the repository at `commit` (e.g. `packs/core` in the factory
   * repo); the content hash covers that subtree only. Absent: the repository root (as before).
   */
  readonly path?: string;
}

/**
 * `factory.lock` (`lockVersion: 1`), one entry per pack; `core` required. v0.8 agentic defence
 * (v1.x D5): an add-on pack is on only when its alias has an own entry here.
 */
export interface FactoryLock {
  readonly lockVersion: 1;
  readonly packs: { readonly core: LockedPack } & { readonly [K in AddOnPack]?: LockedPack<K> };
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
