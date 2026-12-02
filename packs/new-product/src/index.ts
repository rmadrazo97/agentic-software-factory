// `@asf/pack-new-product`: the new-product pack (plan v1.x, module NPR). Off unless the factory
// lock pins it: unlike the core pack, nothing is loaded at import.
export { lintPack } from './check.js';
export { PACK_NAME, SKILL_NAME } from './layout.js';
export {
  isPinned,
  type LockLike,
  loadNewProductPack,
  type NewProductPack,
  type NewProductSkill,
  newProductPackFor,
} from './pack.js';
export {
  OFF_LIST,
  PITCH_LINES,
  type PitchLine,
  type PitchScreen,
  parsePitch,
  SCREENING_LINES,
  type ScreeningReason,
  screenPitch,
} from './pitch.js';
export { formatPackProblem, PACK_RULES, PackError, type PackProblem, type PackRule, PinError } from './problems.js';
export { PACK_ROOT } from './root.js';
