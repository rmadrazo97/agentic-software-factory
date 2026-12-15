export { SERVICE_ROLE } from './connection.js';
export { StoreInputError } from './errors.js';
export { StoreNotBuilt } from './errors-defence.js';
// plan-ofs WP6a: the applied tree's format, read at start to pick the host file.
export { readAppliedSettings, readFactoryFormat, StoreFormatError } from './format.js';
export { MIGRATIONS_DIR, type MigrateOptions, migrate } from './migrate.js';
export { openStore, type PgStore, type StoreOptions, StoreRoleError } from './store.js';
