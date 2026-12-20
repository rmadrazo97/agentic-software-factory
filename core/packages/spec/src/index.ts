// @asf/spec (C6): the `.factory/` loader and its five validation layers (plan §9), and (v0.3) the
// lock, `packs.allow`, the pack tree hash and loader, the policy combine table and the onboarding
// templates (plan-v0.3 §3.4, §3.5); (v0.4 §3.3) `explain`, its full-spec report and its diff.
// AU-8 (issues 14, 29): skills in tiers.
export { APP_SKILL_RULES, appSkillRowsOf, localSkillPaths, readLocalSkill } from './app-skills.js';
export { BUILT_IN_POLICY, combine, DEFAULT_APP_TRIGGERS } from './combine/table.js';
export { BUILT_IN_CORE_PACK, CORE_PACK_ALIAS } from './core-pack.js';
export type { SpecEffectiveConfig } from './effective.js';
export {
  type EffectiveAlertSource,
  EffectiveConfigError,
  effectiveAgentTools,
  effectiveAlertSources,
  effectiveHistory,
  isLogWatchSource,
  nextRunnerOf,
  withPackAgentTools,
} from './effective.js';
export type { ExplainChange, ExplainReport } from './explain/index.js';
export { diffExplainRows, explainTree, filterTarget, flattenEffective } from './explain/index.js';
export type { ValidationOptions, ValidationReport, ValidationTarget } from './loader.js';
export { loadWithPack, spec, validateFactory } from './loader.js';
export type { EffectiveModelMap, ModelMapResult } from './model-map.js';
export { checkModelMap, loadModelMap, MODELS_FILE } from './model-map.js';
export type { OnboardingResult } from './onboard/render.js';
export { LEVEL_TRIGGERS, renderOnboarding } from './onboard/render.js';
export {
  ADD_ON_AGENT_SKILLS,
  ADD_ON_PACK_ENTRIES_MAX,
  AddOnPackError,
  addOnKitText,
  type LoadAddOnPackInput,
  loadAddOnPack,
} from './pack/addon.js';
// The Skills & tools screen: which core pack skills each step kind's kit text composes (legacy tree).
// The Agents screen: a session review's kit and the checks rule's file (legacy tree).
export {
  PACK_CHECKS_RULE_FILE,
  PACK_KIT_COMPOSITION,
  PACK_REVIEW_COMPOSITION,
  PACK_SESSION_COMPOSITION,
} from './pack/layout.js';
export type { LoadPackInput, PackLoadResult } from './pack/load.js';
export { loadPack, loadPackOrThrow, PackLoadError } from './pack/load.js';
export { PackTreeError, treeHash } from './pack/tree-hash.js';
export { MAX_FILE_BYTES } from './parse.js';
export type { SpecNotice } from './problems.js';
export { formatSpecNotice, REQUIRED_RULE, UNSUPPORTED_RULE } from './problems.js';
export { isPlainPackUrl, packUrlAllowed } from './resolve/allow.js';
export type { LockResult } from './resolve/lock.js';
export { formatLock, readLock } from './resolve/lock.js';
export type { SubsetClass, SubsetRow } from './subset-table.js';
export { SUBSET_TABLE } from './subset-table.js';
