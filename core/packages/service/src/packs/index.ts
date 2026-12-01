// V3-13: core as a pinned pack (plan-v0.3 §3.5). `PackSource` for the service context.
export { packAllowed, packRepo, packsAllowOf } from './allow.js';
export { DiskPackCache, gitBlobId } from './cache.js';
export {
  createPackSource,
  LockedPackSource,
  type PackLoader,
  type PackSourceOptions,
} from './source.js';
export {
  DEFAULT_PACK_TREE_LIMITS,
  isPackReadPath,
  type PackTree,
  type PackTreeLimits,
  readPackTree,
} from './tree.js';
