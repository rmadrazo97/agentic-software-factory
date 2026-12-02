// The pack value, and the switch: off unless the factory lock pins the pack (plan v1.x §1, NPR
// "Skill not invoked"; inv-X-3). Nothing is read at import; an unpinned factory reads no file.
import { type AddOnLockLike, type AddOnPack, LockedPackEntrySchema, type PackSkill } from '@asf/api';
import { PACK_NAME, SKILL_NAME } from './layout.js';
import { type PitchScreen, screenPitch } from './pitch.js';
import { PackError, PinError } from './problems.js';
import { PACK_ROOT } from './root.js';
import { readPackSources } from './sources.js';

export interface NewProductSkill extends PackSkill {
  /** `new-product:new-product`. */
  readonly name: string;
  /** Checklists, templates and stack references, by path inside the skill folder. */
  readonly files: Readonly<Record<string, string>>;
}

export interface NewProductPack {
  readonly name: typeof PACK_NAME;
  readonly version: string;
  readonly skills: { readonly 'new-product': NewProductSkill };
  /** The stack reference ids this version ships. */
  readonly stackReferences: readonly string[];
  /** The skill's screening of one pitch page, against this version's stack references. */
  screenPitch(text: string): PitchScreen;
}

/** Reads and checks the pack's shipped files; throws `PackError` on any problem (fail closed). */
export function loadNewProductPack(root: string = PACK_ROOT): NewProductPack {
  const { sources, problems } = readPackSources(root);
  if (problems.length > 0 || sources === null) throw new PackError(problems);
  const { referenceIds } = sources;
  const skill: NewProductSkill = Object.freeze({
    name: `${PACK_NAME}:${SKILL_NAME}`,
    body: `${sources.body}\n`,
    files: Object.freeze({ ...sources.files }),
  });
  return Object.freeze({
    name: PACK_NAME,
    version: sources.version,
    skills: Object.freeze({ 'new-product': skill }),
    stackReferences: Object.freeze([...referenceIds]),
    screenPitch: (text: string) => screenPitch(text, referenceIds),
  });
}

/**
 * The parts of `.factory/factory.lock` this switch reads: api's `AddOnLockLike` (V1x contracts
 * design D5: `ADD_ON_PACKS` holds this alias, so a pin is a lock entry the spec admits).
 */
export type LockLike = AddOnLockLike;

const ALIAS: AddOnPack = PACK_NAME;

/** True when the lock has an entry for this pack's alias. Presence is the only switch. */
export function isPinned(lock: LockLike | null | undefined): boolean {
  const packs = lock?.packs;
  return packs != null && typeof packs === 'object' && Object.hasOwn(packs, ALIAS);
}

/**
 * The pack when the lock pins it, else null. A pin that is not a valid locked source throws
 * `PinError`, and pinned text the lint would refuse throws `PackError`: on and misconfigured
 * fails closed and names itself (inv-X-4). `root` is where the pinned tree was installed.
 */
export function newProductPackFor(lock: LockLike | null | undefined, root: string = PACK_ROOT): NewProductPack | null {
  const packs = lock?.packs;
  if (packs == null || !isPinned(lock)) return null;
  const pin = LockedPackEntrySchema.safeParse(packs[ALIAS]);
  if (!pin.success) {
    const where = pin.error.issues.map((i) => i.path.join('.') || '(entry)').join(', ');
    throw new PinError(`the lock entry "${PACK_NAME}" is not a pinned source (${where})`);
  }
  return loadNewProductPack(root);
}
