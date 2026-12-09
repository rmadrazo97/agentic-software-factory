// #33: a database behind the code. After `git pull` and `pnpm build`, a service started on a schema
// that lacks the newest migrations fails every query that names a new table or column. Those calls
// answered a bare "internal error". This names the likely cause in one fixed line instead.
//
// The service role cannot read `pgmigrations` (by design: initial-migration.test.ts), so the service
// cannot list what is pending; `scripts/poc.sh status` can, as the owner role. Here only the error's
// SQLSTATE is read: 42P01 (undefined_table) and 42703 (undefined_column). A typo in a query raises
// the same codes, so the text says "likely".

/** The SQLSTATEs of a table or column the database does not have. */
const SCHEMA_BEHIND_CODES: ReadonlySet<string> = new Set(['42P01', '42703']);

/** The API error's rule and the log's `rule` field. */
export const SCHEMA_BEHIND_RULE = 'schema-behind';

/** Fixed text: no table, column or query from the error reaches the answer. */
export const SCHEMA_BEHIND_MESSAGE =
  'the database is missing a table or column this service needs, likely a migration not yet applied: run scripts/poc.sh restart (it applies pending migrations; scripts/poc.sh status lists them)';

/** True when `e`, or an error it wraps (`cause`, up to three deep), is a missing table or column. */
export function isSchemaBehind(e: unknown): boolean {
  let cur: unknown = e;
  for (let depth = 0; depth < 4 && cur !== null && typeof cur === 'object'; depth++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string' && SCHEMA_BEHIND_CODES.has(code)) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}
