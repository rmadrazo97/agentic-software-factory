// @asf/factory (plan-ofs WP2a, WP2b): the ASF profile of OFS (profile 1). It holds the x-asf schemas
// (A1), the profile table (A2), the fixed layout and path rules (A3, §4.1), the guardrails (A4) and
// the effective configuration (A5: combine + `fromOfs`, §5.9). It imports only `@asf/api` and
// `@asf/ofs` (never `@asf/service` or the legacy `@asf/spec`); its npm dependencies are ajv,
// ajv-formats and zod.

// ---- WP2b ----
export type { AppSkillFindings, LocalSkillFolder, LocalSkillRead } from './app-skills.js';
export {
  APP_SKILL_RULES,
  appSkillRowsOf,
  checkAddOnSkillPins,
  checkAppSkills,
  effectiveAppSkills,
  localSkills,
  readLocalSkill,
  splitRef,
} from './app-skills.js';
// ---- WP3: the fixed blueprint (§6.4) ----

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
// ---- WP6b: `FactoryApi.load` and the `codeowners` apply check (§7.8, §9) ----
export {
  CODEOWNERS_MAX_BYTES,
  CODEOWNERS_PATHS,
  type CodeownersFile,
  checkCodeowners,
  coversFactoryConfig,
} from './codeowners.js';
export type { AlertCeilings, AsfPolicySpec } from './combine/table.js';
export {
  areaKey,
  BUILT_IN_POLICY,
  combine,
  DEFAULT_APP_TRIGGERS,
  EGRESS_ORDER,
  HISTORY_ORDER,
  ISOLATION_ORDER,
  meet,
  TIER_ORDER,
} from './combine/table.js';
export type { CombinedAppGate, CombinedCeilings, CombinedPolicy } from './combine.js';
export { autopilotFactoryFacts, autopilotOf, combinedOf, toCombined, treePolicy } from './combine.js';
export { cronProblem } from './cron.js';
export type { OfsDeviation } from './deviations.js';
export { OFS_DEVIATIONS } from './deviations.js';
export type { FactoryCode, FactoryDiagnostic, FactoryLayer, Severity } from './diagnostics.js';
export { FACTORY_CODES, hasErrors, layerOf } from './diagnostics.js';
export type {
  CodeSettings,
  EffectiveAlertSource,
  EffectivePacks,
  EffectiveResult,
  FromOfsOptions,
} from './effective.js';
export {
  codeSettingsFromOfs,
  EffectiveConfigError,
  effectiveAgentTools,
  effectiveAlertSources,
  effectiveFromOfs,
  effectiveHistory,
  effectiveLevels,
  fromOfs,
  hookSourceOf,
  isLogWatchSource,
  withPackAgentTools,
} from './effective.js';
export type { LayoutInput } from './fixed.js';
export { AUTOMATION_NAME_RE, checkLayout, DNS_LABEL_RE, ROOT_FILES, UNSUPPORTED_DIRS } from './fixed.js';
export {
  AGENT_REVIEWED_RULE,
  CI_RUNNER_RULE,
  checkGuardrails,
  LEVELS_REMOVED_RULE,
  SECRET_FIXTURE_RULE,
} from './guardrails.js';
// WP6a: the code half checked against the host half (§7.2, §7.3; S23, S25).
export type { CodeDestinations, CodeSecretRefs, HostBindingView, HostTrustView } from './host-checks.js';
export {
  checkHostTrust,
  checkSecretBindings,
  checkSecretsBound,
  checkTrustAnchorsInCode,
  SERVICE_ONLY_USES,
  TRUST_ANCHOR_KEYS,
} from './host-checks.js';
export type { FetchedPack, InstallPlan, PackPin, PlanResult } from './install.js';
export { blueprintIsInstalled, checkPins, frozenDifferences, planInstall, textBytes } from './install.js';
export type { FactoryLoadResult, LoadedFactory, LoadFactoryInput, LoadHostView } from './load.js';
export { loadFactory, OFS_TREE_PREFIX, pinsOfFactory, settingsTrustProblems, toSpecProblem } from './load.js';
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
// plan-ofs WP2c (§11.1): the pure legacy → OFS converter, its secret names and the parity helpers.
export type {
  ConvertOptions,
  ConvertProblem,
  ConvertResult,
  LegacyHost,
  LegacyTree,
  OfsMarkdown,
  OfsTreeDocs,
  SetupStateRow,
} from './migrate/convert.js';
export { ConvertError, convertLegacy, SCAN_AGENT_STAGES } from './migrate/convert.js';
export { hostOfServiceConfig } from './migrate/host-split.js';
export type { ParityIgnore } from './migrate/parity.js';
export {
  applyParityIgnores,
  foldMcpAuthMode,
  normaliseForParity,
  normaliseLegacyServiceConfig,
  PARITY_COMMIT,
  PARITY_IGNORED_PATHS,
  parityDiff,
  secretPathsToBindingNames,
} from './migrate/parity.js';
export { FIXED_SECRET_NAMES, SECRET_NAME_RE, SERVICE_SECRET_USE } from './migrate/secret-names.js';
export { checkModelMap, ModelMapError, toEffectiveModelMap } from './model-map.js';
export type { ModelMapV07, RouteSelection } from './model-route.js';
export {
  modelIdProblem,
  onKeyRoute,
  onSeatPlan,
  pricesFit,
  routeOfMap,
  selectRoute,
  usdProblem,
} from './model-route.js';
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
export type { SandboxCeilings } from './sandbox.js';
export {
  effectiveSandbox,
  effectiveSandboxCeilings,
  egressRank,
  egressWithin,
  hostsOutside,
  isolationWithin,
  RUNNER_SANDBOX_DEFAULTS,
} from './sandbox.js';
// plan-ofs WP6c (§7.3, S19): the whole-tree secret scan `factory migrate` runs before it writes.
export type { RuleOptions, ScanDoc } from './scan.js';
export {
  HEADER_RULES,
  redactSecrets,
  SECRET_NAME_SLOTS,
  SECRET_NAME_VALUE,
  SECRET_SCAN_RULES,
  scanTreeDocs,
  secretRuleOf,
  urlSecretProblem,
} from './scan.js';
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
export type {
  AsfView,
  RunnerSandbox,
  ViewApp,
  ViewAutomation,
  ViewLaneKind,
  ViewRunner,
  ViewWebhook,
  XAsfModels,
} from './view.js';
export { defaultSandboxOf, modelPlanOf, policySpecOf, viewOf } from './view.js';
// ---- WP7c: the settings writer (§7.6) ----
export type {
  AddAppEdit,
  Declared,
  OperationEditKey,
  SetAppPausedEdit,
  SetAppTriggersEdit,
  SetAutomationEnabledEdit,
  SetOperationEdit,
  SetPausedEdit,
  TypedEdit,
  TypedEditKind,
} from './write/edits.js';
export {
  automationFile,
  CONVENTIONS_SKILL_FILE,
  OPERATION_EDIT_KEYS,
  onboardingReportFile,
  TYPED_EDIT_KINDS,
  verifySkillFile,
} from './write/edits.js';
export { changedLines as changedLinesOf } from './write/lines.js';
export {
  codeSpan as onboardingCodeSpan,
  reportMarkdown as onboardingReportMarkdown,
} from './write/onboarding-report.js';
export type { ProposedFile, ProposeInput, ProposeResult } from './write/propose.js';
export { checkDeclared, declaredOf, proposeEdit, splitFrontmatter } from './write/propose.js';
