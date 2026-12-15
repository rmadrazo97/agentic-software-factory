// @asf/factory (plan-ofs WP2a): the ASF profile of OFS (profile 1). It holds the x-asf schemas (A1),
// the profile table (A2) and the fixed layout and path rules (A3, §4.1). It never imports
// `@asf/service`; its dependencies are ajv, ajv-formats and zod.
export type { FactoryCode, FactoryDiagnostic, FactoryLayer, Severity } from './diagnostics.js';
export { FACTORY_CODES, hasErrors } from './diagnostics.js';
export type { LayoutInput } from './fixed.js';
export { AUTOMATION_NAME_RE, checkLayout, DNS_LABEL_RE, ROOT_FILES, UNSUPPORTED_DIRS } from './fixed.js';
// plan-ofs WP2c (§11.1): the pure legacy → OFS converter, its secret names and the parity helpers.
export type {
  ConvertOptions,
  ConvertProblem,
  ConvertResult,
  LegacyHost,
  LegacyTree,
  OfsMarkdown,
  OfsTreeDocs,
  SecretMove,
  SetupStateRow,
} from './migrate/convert.js';
export { ConvertError, convertLegacy, SCAN_AGENT_STAGES } from './migrate/convert.js';
export {
  foldMcpAuthMode,
  normaliseLegacyServiceConfig,
  PARITY_COMMIT,
  PARITY_IGNORED_PATHS,
  parityDiff,
  secretPathsToBindingNames,
} from './migrate/parity.js';
export type { SecretUse } from './migrate/secret-names.js';
export { FIXED_SECRET_NAMES, SECRET_NAME_RE, SECRET_USES } from './migrate/secret-names.js';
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
