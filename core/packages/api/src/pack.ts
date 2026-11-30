// The `CorePack` type (C7). Built in for v0.1 (`packs.core` resolves to it; no lock is read).
// `@asf/pack-core` (WP-6) exports one value of this type; the service reads it through
// `ServiceContext.pack`. All text is fixed: none of it ever holds request, brief or repo text.
import type { InputKind, StepKind } from './steps.js';

export interface PackAgent {
  /** `core:implementer`. */
  readonly name: string;
  /** The role card body: at most 40 lines, names no model, harness or vendor (pack lint). */
  readonly card: string;
}

export interface PackSkill {
  /** `core:triage` or `core:verify`. */
  readonly name: string;
  readonly body: string;
}

export interface CorePack {
  readonly name: 'core';
  /** The pack's version, e.g. `0.1.0`; the reference `packs.core.ref` is inert in v0.1. */
  readonly version: string;
  readonly agents: { readonly implementer: PackAgent };
  readonly skills: { readonly triage: PackSkill; readonly verify: PackSkill };
  /**
   * The fixed system-prompt text per step kind, passed as `kitText` to `Harness.launch` and
   * written to the `--append-system-prompt-file`. Build and fix carry the role card plus the kit
   * rules (the brief arrives only from `get_step_input`); triage and verify carry their skill.
   */
  readonly kitText: Readonly<Record<StepKind, string>>;
  /** The fixed stdin sentence per step kind (triage's stdin is `triageStdin(maskedRequest)`). */
  readonly stdin: Readonly<Record<Exclude<StepKind, 'triage'>, string>>;
  /**
   * Frames the masked request text as data for triage's stdin. Must return text that contains
   * the request verbatim and nothing derived from it.
   */
  triageStdin(maskedRequest: string): string;
  /** Kit start text for `factory start` sessions (`--append-system-prompt-file`). */
  readonly sessionKitText: string;
  /** Which input kind each fixed text asks the agent to fetch with `get_step_input`. */
  readonly inputKinds: Readonly<Record<Exclude<StepKind, 'triage'>, InputKind>>;
}
