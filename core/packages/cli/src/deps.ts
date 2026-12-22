// Everything the commands touch outside their own logic, injected so each command runs against a
// stub server, a temp home and fake prompts in tests. `bin.ts` builds the real set.

import type { ApiClient, HostConfig, SpecApi } from '@asf/api';
import type { LoadedFactory } from '@asf/factory';
import type { StartDeps, StartOptions, StartOutcome } from '@asf/launcher';
import type { validateFactory } from '@asf/spec';

export interface Io {
  out(text: string): void;
  err(text: string): void;
  /**
   * Asks one question and reads one line from the person at the terminal; null when input ended
   * or there is no terminal. The real one never reads piped input (review M2).
   */
  prompt(question: string): Promise<string | null>;
  /**
   * Sign-in item 25: as `prompt`, but what is typed is not shown (a client secret). Absent: this
   * terminal cannot hide input, and nothing secret is asked for.
   */
  promptSecret?(question: string): Promise<string | null>;
  /** True only when both stdin and stdout are terminals (a person, not a pipe or an agent's tool). */
  isInteractive(): boolean;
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

/** The identity-only GitHub client of the device flow (review M1): no permissions at all. */
export type IdentityClientKind = 'github-app' | 'oauth-app';

export type DeviceFlow = (i: {
  clientId: string;
  kind: IdentityClientKind;
  onVerification: (v: DeviceVerification) => void;
}) => Promise<DeviceFlowToken>;

/** `@asf/spec`'s `validateFactory`: the service's own validation layers, with notices. */
export type SpecValidate = typeof validateFactory;

/**
 * The two `@asf/spec` functions `factory install` needs (v0.3 §3.5): the lock reader and the tree
 * hash, the same functions the service's apply uses, so the two cannot disagree.
 */
export type SpecLock = Pick<SpecApi, 'readLock' | 'treeHash'>;

/** `@asf/spec`'s `explain` (v0.4 §3.3): the same resolve and combine code the service applies. */
export type SpecExplain = SpecApi['explain'];

/**
 * plan-ofs WP6c (§11.1 steps 2 and 6): the service's own config functions (`@asf/service/config`),
 * so `factory migrate` compares the parsed service config exactly as start computes it. Typed here
 * by shape: the CLI imports nothing of the service but this, in `real-deps.ts`.
 */
export interface ServiceConfigApi {
  /** `loadServiceConfig`: `service.yaml` read (0600 checks) and parsed, the object start runs on. */
  loadServiceConfig(path: string, home: string): Promise<unknown>;
  /**
   * The object start runs on after an OFS apply: the service's own `appliedSettingsOf` over the
   * loaded tree (its `factory.yaml` files give the key route's secret name), then `mergeHostConfig`
   * with `host.yaml` (§7.1a). Throws the merge's refusal.
   */
  startConfigOf(loaded: LoadedFactory, files: ReadonlyMap<string, Uint8Array>, host: HostConfig, home: string): unknown;
  /**
   * Remote MCP door P5: `parseServiceConfig`, the check start runs on `service.yaml`'s object (path
   * defaults already added). Throws the refusal, which names fields and rules, never a value.
   */
  parseServiceConfig(raw: unknown): unknown;
}

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs the person's own `git` (v0.3 §3.5: `factory install` is local) in `cwd`, never through a
 * shell. Resolves with the exit code; never rejects on a git failure.
 */
export type GitRunner = (cwd: string, args: readonly string[]) => Promise<GitResult>;

/** The `factory start` launcher (WP-8's `factoryStart`); injected so tests use a fake. */
export type StartSession = (opts: StartOptions, deps: StartDeps) => Promise<StartOutcome>;

export interface CliDeps {
  io: Io;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  /**
   * AU-11 (#18): the factory instance this CLI talks to (`--instance <name>` or `ASF_INSTANCE`);
   * absent: `default`, today's single install.
   */
  instance?: string;
  /** AU-11: whether something listens on 127.0.0.1:`port` (`factory instances`); absent: unknown. */
  probePort?(port: number): Promise<boolean>;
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
  /** `@asf/spec`'s `readLock` and `treeHash` (`factory install`). */
  loadSpecLock(): Promise<SpecLock>;
  /** `@asf/spec`'s `explain` (`factory explain`). */
  loadSpecExplain(): Promise<SpecExplain>;
  /**
   * WP6c: the service's config functions (`factory migrate`, and `factory setup remote-mcp` and
   * `factory doctor` on a `service.yaml`); absent: migrate cannot run.
   */
  loadServiceConfigApi?(): Promise<ServiceConfigApi>;
  /** The person's own git (`factory install`, `factory explain --diff`). */
  git: GitRunner;
  /**
   * WP8b: the person's own `gh` (`factory github rulesets`), never through a shell; `input` goes to
   * its stdin. Absent: the command refuses.
   */
  gh?(args: readonly string[], input?: string): Promise<GitResult>;
  loadLauncher(): Promise<StartSession>;
  /** Runs a local script with inherited stdio; resolves to its exit code. */
  runScript(path: string, args: readonly string[]): Promise<number>;
  /** The `factory up` script (WP-16's `scripts/poc.sh`), or null when it cannot be found. */
  upScriptPath(): Promise<string | null>;
  /** Poll interval for `--wait` and `--watch`. */
  pollMs: number;
  /**
   * AU-20: opens a local file in the person's browser (`factory explain-feature --open`); false when
   * nothing could be started. Absent: never opened (the path is printed either way).
   */
  openFile?(path: string): Promise<boolean>;
  /**
   * Sign-in [12]: the device flow that keeps the refresh token (`signin.ts`). Absent: the GitHub
   * sign-in of plan item 12 is not available; today's `deviceFlow` path is unchanged either way.
   */
  deviceSignIn?: DeviceSignIn;
  /** Sign-in [12]: the OS secret store (keychain), or a 0600 file where there is none. */
  secretStore?: SecretStore;
  /** Sign-in [12]: copies a short text (the device code) to the clipboard; false when it could not. */
  copyText?(text: string): Promise<boolean>;
  /** Sign-in [12]: opens an https URL in the person's browser; false when nothing could be started. */
  openUrl?(url: string): Promise<boolean>;
  /**
   * Sign-in [13]: reads `access.fromGitHub` (`person.ts`). Absent: read from the service's `config`
   * answer, false when it says nothing. Tests set it.
   */
  readAccessSwitch?(client: Pick<ApiClient, 'config'>): Promise<boolean>;
}

/**
 * Sign-in [12] (decision §5.2): a device-flow result with its refresh token. A GitHub App with
 * expiring user tokens returns both; an OAuth App (or expiry off) returns no refresh token.
 */
export interface DeviceSignInToken extends DeviceFlowToken {
  refreshToken: string | null;
  refreshExpiresAt: Date | null;
}

export type DeviceSignIn = (i: {
  clientId: string;
  kind: IdentityClientKind;
  onVerification: (v: DeviceVerification) => void;
}) => Promise<DeviceSignInToken>;

/**
 * Sign-in [12]: where the CLI keeps its GitHub sign-in. `key` is a short name (letters, digits,
 * `.`, `-`, `_`); `value` is opaque text that never goes on a command line.
 */
export interface SecretStore {
  /** `keychain` (macOS), `secret-service` (Linux), or `file` (a 0600 file under ~/.config/asf). */
  readonly kind: 'keychain' | 'secret-service' | 'file';
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  /** True when something was deleted. */
  delete(key: string): Promise<boolean>;
}
