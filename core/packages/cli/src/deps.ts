// Everything the commands touch outside their own logic, injected so each command runs against a
// stub server, a temp home and fake prompts in tests. `bin.ts` builds the real set.
import type { SpecApi } from '@asf/api';

export interface Io {
  out(text: string): void;
  err(text: string): void;
  /** Asks one question and reads one line; null when input ended (no answer). */
  prompt(question: string): Promise<string | null>;
}

/** What the user is shown to finish the GitHub device flow. */
export interface DeviceVerification {
  verificationUri: string;
  userCode: string;
  expiresInSeconds: number;
}

/** The result of a device flow: the access token only (the refresh token is dropped). */
export interface DeviceFlowToken {
  token: string;
  /** When GitHub says the token expires; null when expiry is off on the App. */
  expiresAt: Date | null;
}

export type DeviceFlow = (i: {
  clientId: string;
  onVerification: (v: DeviceVerification) => void;
}) => Promise<DeviceFlowToken>;

export interface LaunchRequest {
  key: string;
  agent: string;
  /** Explicit `--app`; the launcher resolves it from the folder otherwise. */
  app: string | null;
  cwd: string;
  homeDir: string;
  apiUrl: string;
  env: Readonly<Record<string, string | undefined>>;
  out(text: string): void;
  err(text: string): void;
}

/** The `factory start` launcher (WP-8). Returns the process exit code. */
export interface Launcher {
  start(r: LaunchRequest): Promise<number>;
}

export interface CliDeps {
  io: Io;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  cwd: string;
  now(): Date;
  sleep(ms: number): Promise<void>;
  /** Injected into the API client (tests may pass a stub); defaults to global fetch. */
  fetch?: typeof fetch;
  /** The `origin` remote URL of the git repo at `cwd`, or null. */
  readOrigin(cwd: string): Promise<string | null>;
  /** The `HEAD` commit of the git repo at `cwd`, or null. */
  readHead(cwd: string): Promise<string | null>;
  deviceFlow: DeviceFlow;
  loadSpec(): Promise<SpecApi>;
  loadLauncher(): Promise<Launcher>;
  /** Runs a local script with inherited stdio; resolves to its exit code. */
  runScript(path: string, args: readonly string[]): Promise<number>;
  /** The `factory up` script (WP-16's `scripts/poc.sh`), or null when it cannot be found. */
  upScriptPath(): Promise<string | null>;
  /** Poll interval for `--wait` and `--watch`. */
  pollMs: number;
}
