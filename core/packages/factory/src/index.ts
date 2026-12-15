// @asf/factory (plan-ofs WP2a): the ASF profile of OFS (profile 1). It holds the x-asf schemas (A1),
// the profile table (A2) and the fixed layout and path rules (A3, §4.1). It never imports
// `@asf/service`; its dependencies are ajv, ajv-formats and zod.

// plan-ofs WP5: packs.allow, lock v2 and `factory install` (the pure half).
export { BUILT_IN_PACKS_ALLOW, isPlainPackUrl, packsAllowOf, packUrlAllowed } from './allow.js';
export type { BlueprintFragment } from './blueprint.js';
export {
  BLUEPRINT_DIFFERS_FIX,
  blueprintUnion,
  canonicalBlueprint,
  checkBlueprint,
  INERT_GATE_KEYS,
  INERT_STAGE_KEYS,
} from './blueprint.js';
export type { FactoryCode, FactoryDiagnostic, FactoryLayer, Severity } from './diagnostics.js';
export { FACTORY_CODES, hasErrors } from './diagnostics.js';
export type { LayoutInput } from './fixed.js';
export { AUTOMATION_NAME_RE, checkLayout, DNS_LABEL_RE, ROOT_FILES, UNSUPPORTED_DIRS } from './fixed.js';
export type { FetchedPack, InstallPlan, PackPin, PlanResult } from './install.js';
export { blueprintIsInstalled, checkPins, frozenDifferences, planInstall, textBytes } from './install.js';
export type { FactoryLockV2, ReadLockResult } from './lock.js';
export {
  formatLock,
  isSafeRelPath,
  isShaRef,
  isTagRef,
  isVendoredShape,
  LOCK_FILE,
  LOCK_PACK_ORDER,
  LOCK_VERSION,
  lockListed,
  PINNED_REF,
  readLock,
} from './lock.js';
export type { PackCheckProblem } from './pack-check.js';
export { checkVendoredPacks, SYNTHETIC_RUNNER, syntheticFactory } from './pack-check.js';
export type {
  PackFromVendoredResult,
  VendoredFiles,
  VendoredLock,
  VendoredLockPack,
  VendoredPacks,
  VendoredPin,
} from './pack-from-vendored.js';
export {
  addOnPackFromVendored,
  CHECKS_SKILL_DIR,
  CORE_SKILL_DIRS,
  composeVendoredStage,
  corePackFromVendored,
  KIT_STAGES,
  NEW_PRODUCT_SKILL_DIR,
  newProductFilesFromVendored,
  ONBOARD_SCRIPTS_DIR,
  packFromVendored,
  REVIEW_STAGE,
  SCAN_STAGE_FILE,
  SESSION_STAGE,
  SIBLING_STAGES,
  trimBlankLines,
} from './pack-from-vendored.js';
export type { AsfPredicate } from './predicates.js';
export { ASF_PREDICATE_KEYS, ASF_PREDICATES, ASF_RUN_ENDED } from './predicates.js';
export type {
  Classification,
  ProfileClass,
  ProfileDoc,
  ProfileDocId,
  ProfileRow,
  ProfileTable,
} from './profile-table.js';
export { checkProfile, classify, PROFILE_DOCS, PROFILE_TABLE } from './profile-table.js';
export type { SchemaPath, SchemaSource, Segment, WalkResult } from './schema-walk.js';
export { formatPath, parsePath, walkSchema } from './schema-walk.js';
export type { XAsfSchemaFile } from './schemas.js';
export {
  checkXAsf,
  DEPLOYMENT_SCHEMA_FILE,
  readXAsfSchema,
  X_ASF_SCHEMA_DIR,
  X_ASF_SCHEMA_FILES,
  xAsfAjv,
} from './schemas.js';
export type { OfsPack } from './vendor.js';
export {
  OFS_PACKS,
  PACK_BLUEPRINT,
  PACK_OFS_DIRS,
  PACK_OFS_MANIFEST,
  vendoredAssets,
  vendoredBlueprint,
  vendoredPath,
  vendorPack,
} from './vendor.js';
