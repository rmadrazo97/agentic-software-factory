// @asf/spec (C6): the `.factory/` loader and its five validation layers (plan §9).
export { BUILT_IN_CORE_PACK, CORE_PACK_ALIAS } from './core-pack.js';
export { EffectiveConfigError } from './effective.js';
export type { ValidationReport, ValidationTarget } from './loader.js';
export { spec, validateFactory } from './loader.js';
export type { EffectiveModelMap, ModelMapResult } from './model-map.js';
export { checkModelMap, loadModelMap, MODELS_FILE } from './model-map.js';
export { MAX_FILE_BYTES } from './parse.js';
export type { SpecNotice } from './problems.js';
export { formatSpecNotice, REQUIRED_RULE, UNSUPPORTED_RULE } from './problems.js';
export type { SubsetClass, SubsetRow } from './subset-table.js';
export { SUBSET_TABLE } from './subset-table.js';
