// The E2B surface the adapter uses, as an interface (plan-v0.6 §3.2: "over an `E2bClient`
// interface; the real client is `fetch` against the Embed API"). Two APIs:
//   - the control plane (REST): templates, sandbox create / list / kill;
//   - envd, the in-VM daemon (one per sandbox): process start (Connect server stream),
//     signal, and file upload / download.
// Shapes follow E2B's public API reference and SDK (see notes/ahead-v06-e2b.md, "Sources");
// spike RT-1a confirms them against E2B Embed.

/** The create request body. Built only by `buildCreateRequest` (inv-49: no other field exists). */
export interface E2bCreateRequest {
  templateID: string;
  /** Seconds until E2B kills the sandbox on its own: the backstop if destroy never comes. */
  timeout: number;
  autoPause: false;
  /**
   * envd requires the access token returned at create, so nothing inside the VM can drive envd.
   * The current OpenAPI marks `secure` deprecated and ignored (tokens are always issued); sent
   * anyway so an older Embed build keeps the token on. Spike RT-1a confirms a token is required.
   */
  secure: true;
  allow_internet_access: false;
  network: {
    /** Exactly one entry: the proxy's sandbox-listener address. */
    allowOut: [string];
    denyOut: ['0.0.0.0/0'];
    allowPublicTraffic: false;
  };
  metadata: E2bMetadata;
}

/**
 * Which sandboxes an adapter instance owns (`metadata.asf`): `v1` for the service's, `conformance`
 * for the conformance suite's (review m7), so the service's reaper never lists, and so never
 * destroys, a suite's microVMs, and the suite's adapter never sees the service's.
 */
export type E2bOwnerTag = 'v1' | 'conformance';

/** Metadata the adapter sets and lists by. `asf` marks sandboxes this adapter owns. */
export interface E2bMetadata {
  asf: E2bOwnerTag;
  asfRunId: string;
  asfStepId: string;
}

export interface E2bCreated {
  sandboxID: string;
  templateID: string;
  /** Present for `secure: true`; held in adapter memory only, never sent into the VM. */
  envdAccessToken: string | null;
  /** Domain envd is served under; null when the deployment routes by header only. */
  domain: string | null;
  envdVersion: string | null;
}

export interface E2bListed {
  sandboxID: string;
  templateID: string;
  metadata: Record<string, string>;
}

export interface E2bTemplate {
  templateID: string;
  buildID: string;
  aliases: string[];
}

/** How to reach one sandbox's envd. */
export interface EnvdConn {
  sandboxId: string;
  accessToken: string | null;
  domain: string | null;
}

/** The in-VM user a process or file operation runs as. `root` only for the template's lockdown. */
export type VmUser = 'asf' | 'root';

export interface ProcessSpec {
  cmd: string;
  args: string[];
  /** Always `{}` from this adapter: the exact environment is set inside the argv (`env -i`). */
  envs: Record<string, string>;
  cwd: string;
  user: VmUser;
}

export type ProcessEvent =
  | { type: 'start'; pid: number }
  | { type: 'stdout'; data: Buffer }
  | { type: 'stderr'; data: Buffer }
  | { type: 'end'; exitCode: number; exited: boolean; status: string };

/** A non-2xx answer (`status` > 0) or a transport failure (`status` 0: refused, reset, timed out). */
export class E2bApiError extends Error {
  override readonly name = 'E2bApiError';
  constructor(
    readonly status: number,
    readonly op: string,
    /** The one cause read from an answer: E2B's own lifetime limit is below what was asked. */
    readonly reason?: 'lifetime-limit',
  ) {
    // Fixed text: no response body, URL or header ever enters an error.
    super(status === 0 ? `e2b ${op}: transport failure` : `e2b ${op}: HTTP ${status}`);
  }
}

export interface E2bClient {
  listTemplates(): Promise<E2bTemplate[]>;
  createSandbox(req: E2bCreateRequest): Promise<E2bCreated>;
  /** Running sandboxes whose metadata holds every given pair. */
  listSandboxes(metadata: Record<string, string>): Promise<E2bListed[]>;
  /** `not-found` for a sandbox that is already gone. */
  killSandbox(sandboxId: string): Promise<'killed' | 'not-found'>;
  /** Server stream of process events; ends after `end`. Aborting `signal` drops the stream. */
  startProcess(conn: EnvdConn, spec: ProcessSpec, signal: AbortSignal): AsyncIterable<ProcessEvent>;
  signalProcess(conn: EnvdConn, pid: number, signal: 'SIGKILL'): Promise<void>;
  uploadFile(conn: EnvdConn, path: string, user: VmUser, data: Buffer): Promise<void>;
  /** Fails (`E2bApiError`) when the file exceeds `maxBytes`. */
  downloadFile(conn: EnvdConn, path: string, user: VmUser, maxBytes: number): Promise<Buffer>;
}
