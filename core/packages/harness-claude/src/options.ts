// Adapter configuration. The S0-dependent values (permission mode, auto-update switch) are
// options with the safer default; every option is validated at construction so a bad value
// stops wiring, never a step.
import { isAbsolute, normalize } from 'node:path';
import {
  CLAUDE_CLEAR_LIST,
  CLAUDE_PERMISSION_MODES,
  type ClaudePermissionMode,
  DEFAULT_AUTOUPDATE_ENV,
  DEFAULT_PERMISSION_MODE,
  DEFAULT_SETTINGS_MAY_LOAD_MID_RUN,
  HARNESS_ROOT,
} from './constants.js';
import { HarnessConfigError } from './errors.js';

export interface ClaudeHarnessOptions {
  /** Absolute path of the pinned binary in the sandbox, e.g. `/opt/asf/harness/2.1.332/claude`. */
  binaryPath: string;
  /**
   * Root under which the pinned binary must live as `<root>/<version>/…` (default `HARNESS_ROOT`).
   * `null` drops the path rule (local tests with a fake binary only); the `--version` check stays.
   */
  pinnedRoot?: string | null;
  /** HOME of the run user in the sandbox (default `/home/asf-run`). */
  home?: string;
  /** PATH in the sandbox (default `/usr/local/bin:/usr/bin:/bin`). */
  path?: string;
  /** LANG in the sandbox (default `C.UTF-8`). */
  lang?: string;
  /** *(S0 question 1)* `dontAsk` (default) or `acceptEdits`. Anything else is refused. */
  permissionMode?: ClaudePermissionMode;
  /** *(S0 question 3)* The auto-update switch variables (default `{ DISABLE_AUTOUPDATER: '1' }`). */
  autoUpdateEnv?: Readonly<Record<string, string>>;
  /** Timeout of `claude --version` (default 30 s). */
  versionTimeoutMs?: number;
  /**
   * *(S3 question 1)* Whether settings or hooks a step writes may load mid-run (default true, the
   * safer answer; wiring passes `ServiceConfig.spikeS3.settingsMayLoadMidRun`). While true,
   * `postStepRefusals` byte-compares harness config after every step that can write. Set false
   * only on a recorded "no" in `core/spikes/s3/RESULTS.md`.
   */
  settingsMayLoadMidRun?: boolean;
  /**
   * v0.7 (3.5; spike KR-2): the CA file the harness trusts besides its own bundle on a key-route
   * launch (`NODE_EXTRA_CA_CERTS`), so it accepts the run's TLS-ending proxy. Default
   * `PROXY_CA_FILE`, where the template's `asf-lockdown` installs the per-sandbox CA.
   */
  proxyCaFile?: string;
}

/** Where `asf-lockdown` (sandbox-e2b template) installs the run's per-sandbox proxy CA. */
export const PROXY_CA_FILE = '/usr/local/share/ca-certificates/asf-proxy.crt';

export interface ResolvedOptions {
  binaryPath: string;
  pinnedRoot: string | null;
  permissionMode: ClaudePermissionMode;
  env: Readonly<Record<string, string>>;
  versionTimeoutMs: number;
  settingsMayLoadMidRun: boolean;
  proxyCaFile: string;
}

const ENV_NAME_RE = /^[A-Z][A-Z0-9_]*$/;
const BASE_ENV_KEYS = ['HOME', 'PATH', 'LANG'];
// A value goes into an `env -i` list and an argv: plain printable text only.
const SAFE_VALUE_RE = /^[\x20-\x7e]*$/;

function absolutePath(
  value: unknown,
  what: string,
  code: 'bad-binary' | 'bad-env' | 'bad-pinned-root' | 'bad-ca-file',
): string {
  if (typeof value !== 'string' || !isAbsolute(value) || normalize(value) !== value || !SAFE_VALUE_RE.test(value)) {
    throw new HarnessConfigError(code, `${what} must be a normalised absolute path`);
  }
  return value;
}

function permissionMode(value: unknown): ClaudePermissionMode {
  const mode = value ?? DEFAULT_PERMISSION_MODE;
  if (!(CLAUDE_PERMISSION_MODES as readonly unknown[]).includes(mode)) {
    throw new HarnessConfigError(
      'bad-permission-mode',
      `permission mode must be one of ${CLAUDE_PERMISSION_MODES.join(', ')}`,
    );
  }
  return mode as ClaudePermissionMode;
}

function autoUpdateEnv(value: Readonly<Record<string, string>> | undefined): Record<string, string> {
  const env = value ?? DEFAULT_AUTOUPDATE_ENV;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    const banned = BASE_ENV_KEYS.includes(k) || (CLAUDE_CLEAR_LIST as readonly string[]).includes(k);
    if (!ENV_NAME_RE.test(k) || banned || typeof v !== 'string' || !SAFE_VALUE_RE.test(v)) {
      throw new HarnessConfigError('bad-env', 'auto-update variables must be plain names outside the clear list');
    }
    out[k] = v;
  }
  return out;
}

export function resolveOptions(o: ClaudeHarnessOptions): ResolvedOptions {
  const binaryPath = absolutePath(o.binaryPath, 'binaryPath', 'bad-binary');
  const pinnedRoot =
    o.pinnedRoot === null ? null : absolutePath(o.pinnedRoot ?? HARNESS_ROOT, 'pinnedRoot', 'bad-pinned-root');
  if (pinnedRoot !== null && !binaryPath.startsWith(`${pinnedRoot}/`)) {
    throw new HarnessConfigError('bad-binary', 'binaryPath must be under the pinned harness root');
  }
  const lang = o.lang ?? 'C.UTF-8';
  if (!SAFE_VALUE_RE.test(lang) || lang === '') throw new HarnessConfigError('bad-env', 'LANG must be plain text');
  const timeout = o.versionTimeoutMs ?? 30_000;
  if (!Number.isInteger(timeout) || timeout <= 0) {
    throw new HarnessConfigError('bad-env', 'versionTimeoutMs must be a positive integer');
  }
  return {
    binaryPath,
    pinnedRoot,
    permissionMode: permissionMode(o.permissionMode),
    env: {
      HOME: absolutePath(o.home ?? '/home/asf-run', 'home', 'bad-env'),
      PATH: pathList(o.path ?? '/usr/local/bin:/usr/bin:/bin'),
      LANG: lang,
      ...autoUpdateEnv(o.autoUpdateEnv),
    },
    versionTimeoutMs: timeout,
    settingsMayLoadMidRun: settingsMayLoadMidRun(o.settingsMayLoadMidRun),
    proxyCaFile: absolutePath(o.proxyCaFile ?? PROXY_CA_FILE, 'proxyCaFile', 'bad-ca-file'),
  };
}

function settingsMayLoadMidRun(value: unknown): boolean {
  if (value === undefined) return DEFAULT_SETTINGS_MAY_LOAD_MID_RUN;
  // A config typo (`"false"`, `0`) must not switch the compare off silently.
  if (typeof value !== 'boolean')
    throw new HarnessConfigError('bad-spike-s3', 'settingsMayLoadMidRun must be a boolean');
  return value;
}

function pathList(value: string): string {
  const parts = value.split(':');
  if (parts.length === 0 || parts.some((p) => !isAbsolute(p) || !SAFE_VALUE_RE.test(p))) {
    throw new HarnessConfigError('bad-env', 'PATH must list absolute folders');
  }
  return value;
}
