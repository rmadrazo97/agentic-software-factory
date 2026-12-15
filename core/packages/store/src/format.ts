// plan-ofs WP6a (§7.2, §11.2): the applied tree's format, read once at start before anything is
// wired, so start can pick its host file. The `format` column arrives with WP6b's store migration
// (`<ts>_ofs_format.sql`); until then it is absent, and absent, NULL or no row all read as legacy.
// `to_jsonb(row)->>'format'` is NULL when the column does not exist, so no migration is needed here
// and no error is swallowed: a connection or role failure still throws.
import type { FactoryFormat } from '@asf/api';
import pg from 'pg';
import { SERVICE_ROLE, serviceClientConfig } from './connection.js';
import { StoreRoleError } from './store.js';

/** Thrown for a stored format this release does not know (never guessed). */
export class StoreFormatError extends Error {
  override readonly name = 'StoreFormatError';
}

/** `factory_state.format` through one service-role connection: `legacy` unless it says `ofs`. */
export async function readFactoryFormat(databaseUrl: string): Promise<FactoryFormat> {
  const client = new pg.Client(serviceClientConfig(databaseUrl));
  // A connection dropped mid-read must surface as this call's rejection, never an unhandled 'error'.
  client.on('error', () => undefined);
  try {
    await client.connect();
    const role = await client.query<{ role: string }>('SELECT current_user AS role');
    if (role.rows[0]?.role !== SERVICE_ROLE) throw new StoreRoleError(`store connections must run as ${SERVICE_ROLE}`);
    const r = await client.query<{ format: string | null }>(
      "SELECT to_jsonb(s) ->> 'format' AS format FROM factory_state s WHERE s.id = 1",
    );
    const format = r.rows[0]?.format ?? null;
    if (format === null || format === 'legacy') return 'legacy';
    if (format === 'ofs') return 'ofs';
    throw new StoreFormatError('factory_state.format holds a value this release does not know');
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * plan-ofs WP6b (§7.1a): `factory_state.applied_settings`, the code half of the service config the
 * last OFS apply validated and stored, through one service-role connection; null while unset (every
 * legacy install, and a store before `ofs_format`). Start reads it only when the format is `ofs`.
 */
export async function readAppliedSettings(databaseUrl: string): Promise<unknown> {
  const client = new pg.Client(serviceClientConfig(databaseUrl));
  client.on('error', () => undefined);
  try {
    await client.connect();
    const role = await client.query<{ role: string }>('SELECT current_user AS role');
    if (role.rows[0]?.role !== SERVICE_ROLE) throw new StoreRoleError(`store connections must run as ${SERVICE_ROLE}`);
    const r = await client.query<{ settings: unknown }>(
      "SELECT to_jsonb(s) -> 'applied_settings' AS settings FROM factory_state s WHERE s.id = 1",
    );
    const settings = r.rows[0]?.settings;
    return settings === undefined ? null : settings;
  } finally {
    await client.end().catch(() => undefined);
  }
}
