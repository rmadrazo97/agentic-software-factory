// @asf/factory (plan-ofs WP2a): the ASF profile of OFS (profile 1). It holds the x-asf schemas (A1),
// the profile table (A2) and the fixed layout and path rules (A3, §4.1). It never imports
// `@asf/service`; its dependencies are ajv, ajv-formats and zod.
export type { FactoryCode, FactoryDiagnostic, FactoryLayer, Severity } from './diagnostics.js';
export { FACTORY_CODES, hasErrors } from './diagnostics.js';
export type { LayoutInput } from './fixed.js';
export { AUTOMATION_NAME_RE, checkLayout, DNS_LABEL_RE, ROOT_FILES, UNSUPPORTED_DIRS } from './fixed.js';
// WP6a: the code half checked against the host half (§7.2, §7.3; S23, S25).
export type { CodeDestinations, CodeSecretRefs, HostBindingView, HostTrustView } from './host-checks.js';
export {
  checkHostTrust,
  checkSecretBindings,
  checkTrustAnchorsInCode,
  SERVICE_ONLY_USES,
  TRUST_ANCHOR_KEYS,
} from './host-checks.js';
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
