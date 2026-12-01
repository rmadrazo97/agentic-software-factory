// How the host reaches `vm/asf-seat-runner`: an argv prefix to which the verb and its arguments
// are appended. In wiring it is `ssh … <seat key login>@<seat box>`, whose key is forced to the
// runner; in local tests it runs the runner script directly. (`sandbox-poc`'s channel, which this
// mirrors, is deleted in V6-12 while the seat box lives until v0.7.)

export interface SeatRunnerChannel {
  /** The argv that reaches the runner; `<verb> <args...>` are appended. */
  readonly prefix: readonly string[];
  /** The argv for `exec` (ssh: also holds the MCP port forward). Defaults to `prefix`. */
  readonly execPrefix?: readonly string[];
  /**
   * The channel process's whole environment besides PATH, HOME and LANG. Nothing of the
   * service's own environment is passed on, so `ssh` has nothing to send.
   */
  readonly env?: Readonly<Record<string, string>>;
}

/**
 * Runs the runner script directly (tests). `env` may set `ASF_SEAT_RUNNER_MODE=user` and
 * `ASF_SEAT_RUNNER_CONF`, which the runner honours only on direct invocation.
 */
export function directSeatChannel(o: { runnerPath: string; env?: Record<string, string> }): SeatRunnerChannel {
  return { prefix: ['/bin/bash', o.runnerPath], env: { ...o.env } };
}

export interface SeatSshChannelOptions {
  /** `user@host` of the forced-command login. */
  target: string;
  identityFile?: string;
  /** An ssh config file (Lima writes one per VM). */
  configFile?: string;
  knownHostsFile?: string;
  port?: number;
  /** The loopback MCP port: `exec` forwards exactly this port from the seat box to the host. */
  mcpPort?: number;
  /** Default `ssh`. */
  sshPath?: string;
}

const TARGET_RE = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/;

/**
 * An ssh channel. Batch mode (no prompt), no agent, X11 or local command; every forward from a
 * config file is cleared except, for `exec`, the one MCP port (the harness's way to the MCP
 * door, plan §3.1), which must succeed or the exec fails. Keepalives end a call to a seat box
 * that stopped answering.
 */
export function sshSeatChannel(o: SeatSshChannelOptions): SeatRunnerChannel {
  if (!TARGET_RE.test(o.target)) throw new TypeError('ssh target must be user@host');
  const port = (p: number) => {
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new TypeError('bad port');
    return String(p);
  };
  const base = [
    o.sshPath ?? 'ssh',
    '-T',
    ...(o.configFile ? ['-F', o.configFile] : []),
    ...(o.identityFile ? ['-i', o.identityFile, '-o', 'IdentitiesOnly=yes'] : []),
    ...(o.knownHostsFile ? ['-o', `UserKnownHostsFile=${o.knownHostsFile}`] : []),
    ...(o.port !== undefined ? ['-p', port(o.port)] : []),
    ...['BatchMode=yes', 'ForwardAgent=no', 'ForwardX11=no', 'PermitLocalCommand=no'].flatMap((x) => ['-o', x]),
    // Options given here win over any config file. No connection sharing (a mux master would
    // carry the MCP forward past the step), no proxy hop, no tunnel; the host key must be known.
    ...[
      'ControlMaster=no',
      'ControlPath=none',
      'ControlPersist=no',
      'ProxyCommand=none',
      'ProxyJump=none',
      'Tunnel=no',
      'StrictHostKeyChecking=yes',
      'UpdateHostKeys=no',
      'ConnectTimeout=15',
      'ServerAliveInterval=15',
      'ServerAliveCountMax=4',
    ].flatMap((x) => ['-o', x]),
  ];
  const prefix = [...base, '-o', 'ClearAllForwardings=yes', '--', o.target];
  if (o.mcpPort === undefined) return { prefix };
  const p = port(o.mcpPort);
  const execPrefix = [...base, '-o', 'ExitOnForwardFailure=yes', '-R', `127.0.0.1:${p}:127.0.0.1:${p}`, '--', o.target];
  return { prefix, execPrefix };
}
