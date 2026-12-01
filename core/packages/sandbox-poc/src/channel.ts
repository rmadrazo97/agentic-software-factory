// How the adapter reaches `asf-runner`: an argv prefix to which the verb and its arguments are
// appended. In wiring it is `ssh … asf-ctl@vm`, whose key is forced to the runner; in local tests
// it runs the runner script directly.

export interface RunnerChannel {
  /** The argv that reaches the runner; `<verb> <args...>` are appended. */
  readonly prefix: readonly string[];
  /** The argv for `exec` (ssh: also holds the MCP port forward). Defaults to `prefix`. */
  readonly execPrefix?: readonly string[];
  /**
   * The channel process's whole environment besides PATH, HOME and LANG. Nothing of the service's
   * own environment is passed on, so `ssh` has nothing to send.
   */
  readonly env?: Readonly<Record<string, string>>;
}

/**
 * Runs the runner script directly (tests). `env` may set `ASF_RUNNER_MODE=user` and
 * `ASF_RUNNER_CONF`, which the runner honours only on direct invocation.
 */
export function directChannel(o: { runnerPath: string; env?: Record<string, string> }): RunnerChannel {
  return { prefix: ['/bin/bash', o.runnerPath], env: { ...o.env } };
}

export interface SshChannelOptions {
  /** `user@host` of the forced-command login (`asf-ctl@…`). */
  target: string;
  identityFile?: string;
  /** An ssh config file (Lima writes one per VM). */
  configFile?: string;
  knownHostsFile?: string;
  port?: number;
  /** The loopback MCP port: `exec` forwards exactly this port from the VM to the host. */
  mcpPort?: number;
  /** Default `ssh`. */
  sshPath?: string;
}

const TARGET_RE = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/;

/**
 * An ssh channel. Batch mode (no prompt), no agent, X11 or local command; every forward from a
 * config file is cleared except, for `exec`, the one MCP port (plan §3: `ssh -R` for MCP only),
 * which must succeed or the exec fails. Keepalives end a call to a VM that stopped answering.
 */
export function sshChannel(o: SshChannelOptions): RunnerChannel {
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
    '-o',
    'BatchMode=yes',
    '-o',
    'ForwardAgent=no',
    '-o',
    'ForwardX11=no',
    '-o',
    'PermitLocalCommand=no',
    // The owner's `~/.ssh/config` is read when no config file is given, and a `Host *` block
    // there must not change how the service reaches the VM. Options given here win over any
    // file. No connection sharing: a mux master would carry the MCP forward past the step and
    // outlive the backstop kill. No proxy hop, no tunnel, and the VM's host key must be known.
    '-o',
    'ControlMaster=no',
    '-o',
    'ControlPath=none',
    '-o',
    'ControlPersist=no',
    '-o',
    'ProxyCommand=none',
    '-o',
    'ProxyJump=none',
    '-o',
    'Tunnel=no',
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'UpdateHostKeys=no',
    '-o',
    'ConnectTimeout=15',
    '-o',
    'ServerAliveInterval=15',
    '-o',
    'ServerAliveCountMax=4',
  ];
  const prefix = [...base, '-o', 'ClearAllForwardings=yes', '--', o.target];
  if (o.mcpPort === undefined) return { prefix };
  const p = port(o.mcpPort);
  const execPrefix = [...base, '-o', 'ExitOnForwardFailure=yes', '-R', `127.0.0.1:${p}:127.0.0.1:${p}`, '--', o.target];
  return { prefix, execPrefix };
}
