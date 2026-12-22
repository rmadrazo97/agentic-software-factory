// Sign-in plan item 25: `factory doctor`, read-only checks of this host's factory files. Today it
// checks the sign-in App (decision "sign in with GitHub" §5.7, §6): its client ID is set and is not
// the factory App's, the console's client-secret file is there, 0600 and yours (never read), and
// GitHub says device flow is on (one public request with the client ID; `--offline` skips it). What
// GitHub's API does not show (the callback URLs, wildcard matching) is listed for a look by hand.
// Remote MCP door P5: with an `mcp.public` block, the block, the public listener on loopback, the
// remote door App, and a client-secret file left behind (`remote-mcp.ts`).
// Console reviews RV-8: with `reviewApp` set, the six `review.*` rows (`setup-review.ts`).
import { lstat } from 'node:fs/promises';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';
import type { DoctorOptions, DoctorRow } from './doctor-row.js';
import { remoteMcpDoctorRows } from './remote-mcp.js';
import { reviewDoctorRows } from './setup-review.js';
import {
  appSettingsUrl,
  LOOPBACK_CALLBACKS,
  probeDeviceFlow,
  readSecretApp,
  readSignInFacts,
  type SignInFacts,
  secretPath,
} from './signin-app.js';

export type { DoctorOptions, DoctorRow, DoctorStatus } from './doctor-row.js';

const SETUP = 'factory setup signin';

async function secretFileRow(deps: CliDeps): Promise<DoctorRow> {
  const path = secretPath(deps);
  const check = 'signin.secret-file';
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(path);
  } catch {
    return { check, status: 'warn', detail: `${path} is missing: the console's web sign-in needs it (${SETUP})` };
  }
  if (!st.isFile()) return { check, status: 'problem', detail: `${path} is not a regular file (a link or folder)` };
  const mode = st.mode & 0o777;
  if ((mode & 0o077) !== 0) {
    return { check, status: 'problem', detail: `${path} is ${mode.toString(8)}, must be 600: chmod 600 ${path}` };
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    return { check, status: 'problem', detail: `${path} is not owned by you` };
  }
  return { check, status: 'ok', detail: `${path}, 0600 and yours (not read)` };
}

/** Whose secret it is: the client ID saved beside it must be the one in the config (never read). */
async function secretAppRow(deps: CliDeps, clientId: string): Promise<DoctorRow> {
  const check = 'signin.secret-app';
  let saved: string | null;
  try {
    saved = await readSecretApp(deps);
  } catch (e) {
    if (e instanceof CliError) return { check, status: 'problem', detail: e.message };
    throw e;
  }
  if (saved === null) {
    return {
      check,
      status: 'warn',
      detail: `which App the secret belongs to is not recorded: run ${SETUP} to save it again`,
    };
  }
  if (saved !== clientId) {
    return {
      check,
      status: 'problem',
      detail: `the secret is for client ID ${saved}, the config names ${clientId}: run ${SETUP} to paste this App's secret`,
    };
  }
  return { check, status: 'ok', detail: `the secret is for client ID ${clientId}` };
}

export async function doctorRows(deps: CliDeps, o: DoctorOptions = {}): Promise<DoctorRow[]> {
  const rows: DoctorRow[] = [];
  let facts: SignInFacts;
  try {
    facts = await readSignInFacts(deps);
  } catch (e) {
    if (e instanceof CliError) return [{ check: 'config', status: 'problem', detail: e.message }];
    throw e;
  }
  if (facts.files.length === 0) {
    rows.push({ check: 'config', status: 'problem', detail: 'no host.yaml or service.yaml: run scripts/poc-setup.sh' });
    return rows;
  }
  const id = facts.identity;
  if (id === null) {
    rows.push({ check: 'signin.client', status: 'problem', detail: `no identityApp.clientId: run ${SETUP}` });
  } else {
    rows.push({ check: 'signin.client', status: 'ok', detail: `client ID ${id.clientId} (${id.kind}, ${id.from})` });
    if (facts.identityDisagree) {
      rows.push({
        check: 'signin.config-agree',
        status: 'problem',
        detail: `host.yaml names ${facts.identityDisagree.host}, service.yaml ${facts.identityDisagree.service} (factory login uses service.yaml)`,
      });
    }
    if (facts.factoryClientId === id.clientId) {
      rows.push({
        check: 'signin.not-factory-app',
        status: 'problem',
        detail: `it is the factory App's client ID: make a separate App (${SETUP} --replace)`,
      });
    }
  }
  const secretRow = await secretFileRow(deps);
  rows.push(secretRow);
  if (id !== null && secretRow.status === 'ok') rows.push(await secretAppRow(deps, id.clientId));
  const settings = appSettingsUrl(null, facts.organisation);
  if (id !== null) {
    if (o.offline) {
      rows.push({ check: 'signin.device-flow', status: 'unknown', detail: 'not asked (--offline)' });
    } else {
      const p = await probeDeviceFlow(deps, id.clientId);
      rows.push(
        p === 'on'
          ? { check: 'signin.device-flow', status: 'ok', detail: 'on (GitHub answered with a device code)' }
          : p === 'off'
            ? {
                check: 'signin.device-flow',
                status: 'problem',
                detail: `off: tick "Enable Device Flow" on the App's page (${settings}); factory login needs it`,
              }
            : p === 'unknown-client'
              ? {
                  check: 'signin.device-flow',
                  status: 'problem',
                  detail: `GitHub does not know client ID ${id.clientId} (deleted?): ${SETUP} --replace`,
                }
              : { check: 'signin.device-flow', status: 'unknown', detail: 'could not reach github.com' },
      );
    }
    rows.push({
      check: 'signin.callbacks',
      status: 'look',
      detail: `on the App's page (${settings}): ${LOOPBACK_CALLBACKS.join(', ')} and "<https origin>/_console/signin/callback" for each URL people use; wildcard matching off on each`,
    });
  }
  // Remote MCP door (spec 6, 9.2): rows only when a file has the mcp.public block, or its secret
  // file is still here; a default install sees the same rows as before.
  rows.push(...(await remoteMcpDoctorRows(deps, facts, o)));
  // The review App (SA/RV spec 4.4): rows only when a file has reviewApp, or its secret file is here.
  rows.push(...(await reviewDoctorRows(deps, facts, o)));
  return rows;
}

export async function doctorCommand(deps: CliDeps, o: DoctorOptions = {}): Promise<ExitCode> {
  const rows = await doctorRows(deps, o);
  if (o.json) {
    deps.io.out(JSON.stringify({ rows }, null, 2));
  } else {
    const w = Math.max(...rows.map((r) => r.check.length));
    for (const r of rows) deps.io.out(`${r.check.padEnd(w)}  ${r.status.padEnd(7)}  ${line(r.detail)}`);
  }
  return rows.some((r) => r.status === 'problem') ? EXIT.refused : EXIT.ok;
}
