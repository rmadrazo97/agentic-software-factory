// Everything the commands touch outside their own logic, injected so each command runs against a
// stub server, a temp home and fake prompts in tests. `bin.ts` builds the real set.
import type { StartDeps, StartOptions, StartOutcome } from '@asf/launcher';
import type { validateFactory } from '@asf/spec';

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

/** `@asf/spec`'s `validateFactory`: the service's own validation layers, with notices. */
export type SpecValidate = typeof validateFactory;

/** The `factory start` launcher (WP-8's `factoryStart`); injected so tests use a fake. */
export type StartSession = (opts: StartOptions, deps: StartDeps) => Promise<StartOutcome>;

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
  loadValidator(): Promise<SpecValidate>;
  loadLauncher(): Promise<StartSession>;
  /**
   * The fixed kit start text for `factory start` (`CorePack.sessionKitText`). Interim source: the
   * core pack's `kit/session.md` beside this checkout, until the `config` action serves it (request WP-8).
   */
  loadSessionKit(): Promise<string>;
  /** Runs a local script with inherited stdio; resolves to its exit code. */
  runScript(path: string, args: readonly string[]): Promise<number>;
  /** The `factory up` script (WP-16's `scripts/poc.sh`), or null when it cannot be found. */
  upScriptPath(): Promise<string | null>;
  /** Poll interval for `--wait` and `--watch`. */
  pollMs: number;
}
