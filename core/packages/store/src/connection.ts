import type pg from 'pg';

/**
 * The group role that holds the service's grants (migration 0c). Every store connection runs
 * as it, whatever login the URL names: a table owner or superuser would bypass the grants that
 * make `run_log` append-only.
 */
export const SERVICE_ROLE = 'asf_service';

/**
 * Client config for a service connection. The role is set in the startup packet
 * (`-c role=asf_service`), so no query ever runs under the login role. An `options` parameter
 * in the URL is dropped: node-postgres would let it override ours.
 */
export function serviceClientConfig(databaseUrl: string): pg.ClientConfig {
  const url = new URL(databaseUrl);
  url.searchParams.delete('options');
  return { connectionString: url.toString(), options: `-c role=${SERVICE_ROLE}` };
}
