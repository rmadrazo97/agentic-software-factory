// EnvoyRunner (plan-v0.6 §3.3 "Processes", V6-5): the `Proxy` wiring uses. Per run it
// - refuses a plan that fails `planProblems` or an inject rule without a usable secret (every
//   refusal at once, `ProxyRefused`), and refuses to start at all unless the host firewall for the
//   Envoy user is in place (`host-firewall.ts`: the config alone cannot refuse a listed name that
//   resolves to a private address) and the binary's sha256 is the pinned one;
// - writes a run folder (0700) under `runRoot`: the rendered config (re-checked with
//   `checkEnvoyConfig`), the per-sandbox CA's leaf and the inject secrets as SDS files (0600), an
//   empty access log, `handle.json` (no secret) and `pid` (written right after spawn, so a crash
//   while Envoy gets ready never leaves an unlisted Envoy: review m5);
// - never hands a sandbox listener's port out twice within `portQuarantineMs` (review M1): a
//   microVM whose `destroy` failed after its proxy stopped or crashed keeps its one allowed
//   address, and no later run's proxy (perhaps with a wider plan) may bind it. Kept on disk
//   (`<runRoot>/ports.json`), so a restart keeps it too;
// - starts `envoy` as `runAs` with an empty environment, waits for both listeners, and reports an
//   exit it did not ask for through `onExit` (once), then removes the folder;
// - reads denials from the access log with `DenialReader`.
// `list` and `stop` also see a run folder an earlier service process left (restart recovery and
// the reaper, inv-55): a live Envoy whose command line names that folder's config is listed and
// can be stopped; a folder whose Envoy is gone is removed, since it holds a key and secrets.
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, chown, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import net, { type AddressInfo, isIP } from 'node:net';
import { join } from 'node:path';
import {
  EGRESS_PLAN_RULES,
  type EgressPlan,
  type ModelBinding,
  type ProxyDenial,
  type ProxyHandle,
  ProxyRefused,
  type Proxy as ProxySeam,
  type ProxySpec,
  type Refusal,
} from '@asf/seams';
import { makeSandboxCa } from './ca.js';
import { DenialReader } from './denials.js';
import { type GuardResult, probeHostFirewall } from './host-firewall.js';
import { planProblems } from './plan.js';
import { envoyRunFiles, renderEnvoy } from './render.js';
import { checkEnvoyConfig } from './validate.js';

export interface EnvoyRunnerOptions {
  /** The pinned binary and its `sha256:<hex>` (`DeployConfig.proxy.envoyBin`, `envoyDigest`). */
  envoyBin: string;
  envoyDigest: string;
  /** The IPv4 address both listeners bind (`DeployConfig.proxy.listenHost`). */
  listenHost: string;
  /** The seat listener's fixed port (`DeployConfig.proxy.seatPort`). 0: any free port (tests). */
  seatPort: number;
  /** Where run folders are made (0700 each). Absolute. */
  runRoot: string;
  /**
   * The OS user Envoy runs as: the host firewall is keyed on its uid. Null: Envoy runs as this
   * process's user, which the firewall cannot tell apart, so the default guard refuses.
   */
  runAs: { uid: number; gid: number } | null;
  /**
   * Checked before every start (review m4: a firewall flushed or reloaded while the service runs
   * refuses the next start); a failure refuses that start. Default: `probeHostFirewall(runAs)`.
   * Tests that have no firewall pass their own and say why.
   */
  guard?: () => Promise<GuardResult>;
  /**
   * How long a sandbox listener's port is never handed out again (review M1). At least the
   * microVM's lifetime (the E2B adapter's `lifetimeS`, 4 h by default). Default 4 h 15 min.
   */
  portQuarantineMs?: number;
  /** Test hook: where a free port comes from. Default: the kernel's (bind port 0). */
  freePort?: (host: string) => Promise<number>;
  /** How long both listeners may take to accept. Default 15 s. */
  readyTimeoutMs?: number;
  /** How long `stop` waits after SIGTERM before SIGKILL. Default 5 s. */
  stopTimeoutMs?: number;
  /**
   * Test hook: the command that runs the binary (a stand-in under `node`; the real one inside a
   * fixture's mount namespace). Default: the binary itself. With `switchesUser`, the command itself
   * drops to `runAs` (it must first do something as this process's user), so it is spawned as-is.
   */
  launch?: (
    bin: string,
    args: string[],
    runAs: { uid: number; gid: number } | null,
  ) => { command: string; args: string[]; switchesUser?: boolean };
}

export type EnvoyRunnerErrorCode = 'unguarded' | 'digest-mismatch' | 'start-failed';

/** A start that failed for a reason outside the plan. Its message never holds a secret. */
export class EnvoyRunnerError extends Error {
  override readonly name = 'EnvoyRunnerError';
  constructor(
    readonly code: EnvoyRunnerErrorCode,
    message: string,
  ) {
    super(`envoy runner: ${code}: ${message}`);
  }
}

interface Live {
  handle: ProxyHandle;
  runDir: string;
  child: ChildProcess;
  exited: Promise<void>;
  stopping: boolean;
  exitHandled: boolean;
  exitCbs: (() => void)[];
  reader: DenialReader;
}

const ID_RE = /^envoy-[A-Za-z0-9._-]{1,80}-[0-9a-f]{8}$/;
/** The quarantine file under `runRoot` (never an ID: `list` skips it). */
const PORTS_FILE = 'ports.json';
const DEFAULT_PORT_QUARANTINE_MS = (4 * 3600 + 15 * 60) * 1000;
/** How many fresh ports a start tries before it gives up. */
const PORT_TRIES = 64;
/** Whom the CA of a run without read hosts may vouch for (RFC 2606: `.invalid` never resolves). */
const NO_READ_HOST = 'no-read-host.invalid';
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
/** Runs remembered after they end (denial counts for a late `collect`; a late `onExit`). */
const KEPT_AFTER_EXIT = 64;

export class EnvoyRunner implements ProxySeam {
  readonly adapter = 'envoy';
  /** The Envoy model filters (key, meter, request guard) wait for spikes T-1 and ID-1 (review fix W2). */
  readonly carriesModelRule = false;
  private readonly live = new Map<string, Live>();
  /** Run folders being set up by this process: `list` must not take them for leftovers. */
  private readonly starting = new Set<string>();
  private readonly finalDenials = new Map<string, ProxyDenial[]>();
  private readonly crashed = new Map<string, Live>();
  private digestKey: string | null = null;
  /** Port claims, one at a time (the quarantine file is read, extended and written). */
  private portLock: Promise<unknown> = Promise.resolve();

  constructor(readonly opts: EnvoyRunnerOptions) {
    if (!opts.runRoot.startsWith('/')) throw new EnvoyRunnerError('start-failed', 'runRoot must be absolute');
    if (isIP(opts.listenHost) !== 4) throw new EnvoyRunnerError('start-failed', 'listenHost must be IPv4');
    // Review m1: the wildcard (or a broadcast or multicast address) would make each run's
    // listeners an unauthenticated relay for anyone who reaches this host.
    if (!isUnicastListenHost(opts.listenHost))
      throw new EnvoyRunnerError('start-failed', 'listenHost must be one unicast address, never 0.0.0.0');
  }

  async start(plan: EgressPlan, secrets: Record<string, string>, model?: ModelBinding): Promise<ProxyHandle> {
    const problems: Refusal[] = planProblems(plan).map((p) => ({ rule: EGRESS_PLAN_RULES.badPlan, message: p }));
    // v0.7: the Envoy model filters wait for spike S7 (plan-v0.7 §8, V7-4 "T-1 for the Envoy
    // filter"): which filter writes the key is ID-1, the admit and record filters are T-1. Until
    // then a model rule (or a binding) is refused here; the rendering is pinned by golden files.
    if (plan.model || model)
      problems.push({
        rule: EGRESS_PLAN_RULES.badModelRule,
        message: 'model: the Envoy model filters wait for spikes T-1 and ID-1',
      });
    if (plan.mcp) problems.push({ rule: EGRESS_PLAN_RULES.badMcpRule, message: 'mcp: the MCP door is not served yet' });
    plan.sandbox.inject.forEach((r, i) => {
      const s = secrets[r.secretRef];
      if (typeof s !== 'string' || s.length === 0 || /[\r\n\0]/.test(s))
        problems.push({
          rule: EGRESS_PLAN_RULES.missingSecret,
          message: `inject[${i}]: no usable secret for its secretRef`,
        });
    });
    if (problems.length > 0) throw new ProxyRefused(problems);

    // Every start (review m4): an ok is never cached, so a flushed table refuses the next start.
    const guard = await (this.opts.guard ?? (() => this.defaultGuard()))();
    if (!guard.ok) throw new EnvoyRunnerError('unguarded', guard.reason);
    await this.checkDigest();

    const id = `envoy-${plan.runId}-${randomBytes(4).toString('hex')}`;
    if (!ID_RE.test(id)) throw new ProxyRefused([{ rule: EGRESS_PLAN_RULES.badPlan, message: 'runId' }]);
    // With its own user, Envoy must traverse the root to reach its folder, but not list it (0711).
    const rootMode = this.opts.runAs ? 0o711 : 0o700;
    await mkdir(this.opts.runRoot, { recursive: true, mode: rootMode });
    await chmod(this.opts.runRoot, rootMode);
    const runDir = join(this.opts.runRoot, id);
    this.starting.add(id);
    try {
      await mkdir(runDir, { mode: 0o700 });
      await chmod(runDir, 0o700);
      return await this.launch(id, runDir, plan, secrets);
    } catch (e) {
      await rm(runDir, { recursive: true, force: true });
      throw e;
    } finally {
      this.starting.delete(id);
    }
  }

  async stop(h: ProxyHandle): Promise<void> {
    const l = this.live.get(h.id);
    if (l) {
      l.stopping = true;
      this.keepFinal(h.id, await l.reader.read().catch(() => []));
      await terminate(l.child, l.exited, this.opts.stopTimeoutMs ?? 5000);
      this.live.delete(h.id);
      await rm(l.runDir, { recursive: true, force: true });
      return;
    }
    // A run folder an earlier process left.
    if (!ID_RE.test(h.id)) return;
    const runDir = join(this.opts.runRoot, h.id);
    const pid = await this.livePid(runDir);
    if (pid !== null) await killPid(pid, this.opts.stopTimeoutMs ?? 5000);
    await rm(runDir, { recursive: true, force: true });
  }

  async list(runId?: string): Promise<ProxyHandle[]> {
    const out = new Map<string, ProxyHandle>();
    for (const l of this.live.values()) out.set(l.handle.id, l.handle);
    let names: string[] = [];
    try {
      names = await readdir(this.opts.runRoot);
    } catch {}
    for (const name of names) {
      if (out.has(name) || this.starting.has(name) || !ID_RE.test(name)) continue;
      const runDir = join(this.opts.runRoot, name);
      const handle = await readHandle(runDir, name);
      if (!handle) continue;
      if ((await this.livePid(runDir)) === null) {
        // Envoy is gone: the folder holds only a leaf key and secrets nobody serves.
        await rm(runDir, { recursive: true, force: true });
        continue;
      }
      out.set(name, handle);
    }
    return [...out.values()].filter((h) => runId === undefined || h.runId === runId);
  }

  onExit(h: ProxyHandle, cb: () => void): void {
    const l = this.live.get(h.id) ?? this.crashed.get(h.id);
    if (!l) return;
    // Registered after the crash was handled: the proxy is already gone, so say so now.
    if (l.exitHandled) queueMicrotask(cb);
    else l.exitCbs.push(cb);
  }

  async denials(h: ProxyHandle): Promise<ProxyDenial[]> {
    const l = this.live.get(h.id);
    if (l) return l.reader.read();
    const kept = this.finalDenials.get(h.id);
    if (kept) return kept.map((d) => ({ ...d }));
    if (!ID_RE.test(h.id)) return [];
    return new DenialReader({ path: envoyRunFiles(join(this.opts.runRoot, h.id)).accessLog }).read();
  }

  // ---- internals ----

  private async defaultGuard(): Promise<GuardResult> {
    if (!this.opts.runAs)
      return { ok: false, reason: 'Envoy must run as its own user so the host firewall can tell it apart' };
    if (this.opts.runAs.uid === 0) return { ok: false, reason: 'Envoy may not run as root' };
    return probeHostFirewall(this.opts.runAs);
  }

  private async checkDigest(): Promise<void> {
    const { envoyBin, envoyDigest } = this.opts;
    if (!DIGEST_RE.test(envoyDigest)) throw new EnvoyRunnerError('digest-mismatch', 'envoyDigest is not sha256:<hex>');
    let s: Awaited<ReturnType<typeof stat>>;
    try {
      s = await stat(envoyBin);
    } catch {
      throw new EnvoyRunnerError('start-failed', 'the Envoy binary is missing');
    }
    const key = `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}`;
    if (this.digestKey === key) return;
    const digest = `sha256:${await sha256File(envoyBin)}`;
    if (digest !== envoyDigest) throw new EnvoyRunnerError('digest-mismatch', 'the Envoy binary is not the pinned one');
    this.digestKey = key;
  }

  private async launch(
    id: string,
    runDir: string,
    plan: EgressPlan,
    secrets: Record<string, string>,
  ): Promise<ProxyHandle> {
    const files = envoyRunFiles(runDir);
    const host = this.opts.listenHost;
    // Never the seat port, even while no seat listener holds it: the sandbox reaches only its own
    // (inv-48); never a port in quarantine (review M1).
    const sandboxPort = await this.claimSandboxPort(host);
    const seatPort = plan.seat ? this.opts.seatPort || (await this.seatPortBeside(host, sandboxPort)) : null;

    // Every run gets its own CA: the sandbox refuses a proxy without exactly one certificate. Only
    // read hosts have their TLS ended, so without one the leaf is dropped, no file is written, and
    // the CA is constrained to a name nobody can hold: it vouches for nothing.
    const readHosts = [...new Set([...plan.sandbox.mirrors, ...plan.sandbox.inject.map((r) => r.host)])];
    const ca = await makeSandboxCa(readHosts.length > 0 ? readHosts : [NO_READ_HOST]);
    const owned: string[] = [runDir];
    if (readHosts.length > 0) {
      await mkdir(join(runDir, 'sds'), { mode: 0o700 });
      await chmod(join(runDir, 'sds'), 0o700);
      owned.push(join(runDir, 'sds'));
      await writeSecretFile(files.leafSds, leafSds(ca.leafCertPem, ca.leafKeyPem));
      owned.push(files.leafSds);
    }
    for (const ref of [...new Set(plan.sandbox.inject.map((r) => r.secretRef))]) {
      await writeSecretFile(files.secretSds(ref), genericSecretSds(ref, secrets[ref] ?? ''));
      owned.push(files.secretSds(ref));
    }

    const config = renderEnvoy(plan, {
      runDir,
      sandboxListener: { address: host, port: sandboxPort },
      seatListener: seatPort === null ? null : { address: host, port: seatPort },
    });
    const configProblems = checkEnvoyConfig(config, plan);
    if (configProblems.length > 0)
      throw new ProxyRefused(configProblems.map((message) => ({ rule: EGRESS_PLAN_RULES.badPlan, message })));
    await writeSecretFile(files.config, `${JSON.stringify(config, null, 2)}\n`);
    await writeSecretFile(files.accessLog, '');
    owned.push(files.config, files.accessLog);

    const handle: ProxyHandle = {
      id,
      runId: plan.runId,
      sandbox: { url: `http://${host}:${sandboxPort}`, caPem: ca.caPem } satisfies ProxySpec,
      seat: seatPort === null ? null : { url: `http://${host}:${seatPort}`, caPem: '' },
    };
    await writeFile(join(runDir, 'handle.json'), `${JSON.stringify(handle)}\n`, { mode: 0o600 });

    const runAs = this.opts.runAs;
    if (runAs) for (const p of owned) await chown(p, runAs.uid, runAs.gid);

    const args = [
      '--config-path',
      files.config,
      '--mode',
      'serve',
      '--disable-hot-restart',
      '--concurrency',
      '2',
      '--log-level',
      'warn',
      // The access log is the denial count's source (`denials`); Envoy flushes it every 10 s by
      // default, so a read during the step would lag that far behind.
      '--file-flush-interval-msec',
      '1000',
    ];
    const cmd = this.opts.launch?.(this.opts.envoyBin, args, runAs) ?? { command: this.opts.envoyBin, args };
    const child = spawn(cmd.command, cmd.args, {
      cwd: runDir,
      env: {},
      stdio: ['ignore', 'ignore', 'pipe'],
      ...(runAs && !cmd.switchesUser ? { uid: runAs.uid, gid: runAs.gid } : {}),
    });
    // Review m5: at once, so a service that dies while Envoy gets ready leaves a folder whose
    // Envoy `list` finds (`livePid` checks the command line) and the reaper stops.
    if (child.pid !== undefined) await writeFile(join(runDir, 'pid'), `${child.pid}\n`, { mode: 0o600 });
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-2048);
    });
    const exited = new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.once('error', () => resolve());
    });
    const l: Live = {
      handle,
      runDir,
      child,
      exited,
      stopping: false,
      exitHandled: false,
      exitCbs: [],
      reader: new DenialReader({ path: files.accessLog }),
    };

    const ready = await waitReady(
      host,
      [sandboxPort, ...(seatPort === null ? [] : [seatPort])],
      exited,
      this.opts.readyTimeoutMs ?? 15_000,
    );
    // Exited right after its listeners answered: as good as not started.
    const outcome = ready === 'ready' && (child.exitCode !== null || child.signalCode !== null) ? 'exited' : ready;
    if (outcome !== 'ready') {
      await terminate(child, exited, 2000);
      const detail = redact(stderr, Object.values(secrets)).trim().split('\n').slice(-3).join(' | ');
      throw new EnvoyRunnerError(
        'start-failed',
        `${outcome === 'exited' ? `envoy exited (${child.exitCode ?? child.signalCode})` : 'listeners not ready in time'}${detail ? `: ${detail}` : ''}`,
      );
    }
    this.live.set(id, l);
    void exited.then(async () => {
      if (l.stopping) return;
      // An exit nobody asked for: proxy loss (inv-47). Callbacks run once; the folder goes.
      this.live.delete(id);
      this.crashed.set(id, l);
      trim(this.crashed, KEPT_AFTER_EXIT);
      this.keepFinal(id, await l.reader.read().catch(() => []));
      await rm(runDir, { recursive: true, force: true }).catch(() => {});
      l.exitHandled = true;
      for (const cb of l.exitCbs.splice(0)) {
        try {
          cb();
        } catch {}
      }
    });
    return handle;
  }

  private freePortOf(host: string): Promise<number> {
    return (this.opts.freePort ?? freePort)(host);
  }

  /**
   * A free port for the seat listener that is never the sandbox port just claimed: neither is bound
   * yet, so the OS may hand out the same free port twice (seen on CI as "the seat and sandbox
   * listeners share an address and port").
   */
  private async seatPortBeside(host: string, sandboxPort: number): Promise<number> {
    for (let i = 0; i < PORT_TRIES; i += 1) {
      const port = await this.freePortOf(host);
      if (port !== sandboxPort) return port;
    }
    throw new EnvoyRunnerError('start-failed', 'no free seat port apart from the sandbox port');
  }

  /**
   * A free port for a sandbox listener that is neither the seat port nor in quarantine, recorded
   * in the quarantine file before Envoy starts (review M1). An unreadable file refuses the start.
   */
  private claimSandboxPort(host: string): Promise<number> {
    const claim = this.portLock.then(async () => {
      const path = join(this.opts.runRoot, PORTS_FILE);
      const now = Date.now();
      const held = await readQuarantine(path);
      for (const [p, until] of held) if (until <= now) held.delete(p);
      for (let i = 0; i < PORT_TRIES; i += 1) {
        const port = await this.freePortOf(host);
        if (port === this.opts.seatPort || held.has(port)) continue;
        held.set(port, now + (this.opts.portQuarantineMs ?? DEFAULT_PORT_QUARANTINE_MS));
        const tmp = `${path}.${process.pid}.tmp`;
        await writeFile(tmp, `${JSON.stringify(Object.fromEntries(held))}\n`, { mode: 0o600 });
        await rename(tmp, path);
        return port;
      }
      throw new EnvoyRunnerError('start-failed', 'no free port outside the quarantine');
    });
    this.portLock = claim.catch(() => undefined);
    return claim;
  }

  private keepFinal(id: string, d: ProxyDenial[]): void {
    this.finalDenials.set(id, d);
    trim(this.finalDenials, KEPT_AFTER_EXIT);
  }

  /** The pid of a live Envoy serving this run folder's config, or null. */
  private async livePid(runDir: string): Promise<number | null> {
    let pid: number;
    try {
      pid = Number((await readFile(join(runDir, 'pid'), 'utf8')).trim());
    } catch {
      return null;
    }
    if (!Number.isInteger(pid) || pid <= 1) return null;
    try {
      // A pid can be reused: only a process whose argv names this folder's config is ours.
      const argv = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0');
      return argv.includes(envoyRunFiles(runDir).config) ? pid : null;
    } catch {
      return null;
    }
  }
}

// ---- SDS files (JSON is YAML; Envoy reads a path_config_source by its extension) ----

const SECRET_TYPE = 'type.googleapis.com/envoy.extensions.transport_sockets.tls.v3.Secret';

/** The SDS file of the ended-TLS listener's certificate (`render.ts` names it `sandbox_leaf`). */
export function leafSds(certPem: string, keyPem: string): string {
  return `${JSON.stringify({
    resources: [
      {
        '@type': SECRET_TYPE,
        name: 'sandbox_leaf',
        tls_certificate: { certificate_chain: { inline_string: certPem }, private_key: { inline_string: keyPem } },
      },
    ],
  })}\n`;
}

/** The SDS file of one inject rule's secret (`render.ts` names it by its `secretRef`). */
export function genericSecretSds(name: string, value: string): string {
  return `${JSON.stringify({
    resources: [{ '@type': SECRET_TYPE, name, generic_secret: { secret: { inline_string: value } } }],
  })}\n`;
}

// ---- helpers ----

async function writeSecretFile(path: string, text: string): Promise<void> {
  await writeFile(path, text, { mode: 0o600, flag: 'wx' });
  await chmod(path, 0o600);
}

/** The quarantine (port → until, ms since the epoch). Missing: empty. Unreadable: refused. */
async function readQuarantine(path: string): Promise<Map<number, number>> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw new EnvoyRunnerError('start-failed', 'the port quarantine file is unreadable');
  }
  const out = new Map<number, number>();
  try {
    const o = JSON.parse(text) as unknown;
    if (o === null || typeof o !== 'object' || Array.isArray(o)) throw new Error('shape');
    for (const [k, v] of Object.entries(o)) {
      const port = Number(k);
      if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof v !== 'number') throw new Error('entry');
      out.set(port, v);
    }
  } catch {
    throw new EnvoyRunnerError('start-failed', 'the port quarantine file is corrupt');
  }
  return out;
}

/** One unicast IPv4 address: not 0.0.0.0/8, the broadcast address or 224.0.0.0/3. */
export function isUnicastListenHost(host: string): boolean {
  if (isIP(host) !== 4) return false;
  const first = Number(host.split('.')[0]);
  return first !== 0 && first < 224 && host !== '255.255.255.255';
}

async function readHandle(runDir: string, id: string): Promise<ProxyHandle | null> {
  try {
    const h = JSON.parse(await readFile(join(runDir, 'handle.json'), 'utf8')) as ProxyHandle;
    if (h.id !== id || typeof h.runId !== 'string' || typeof h.sandbox?.url !== 'string') return null;
    return { id: h.id, runId: h.runId, sandbox: h.sandbox, seat: h.seat ?? null };
  } catch {
    return null;
  }
}

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (d) => hash.update(d))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

async function freePort(host: string): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((resolve, reject) => {
    s.once('error', reject);
    s.listen(0, host, resolve);
  });
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}

function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(1000, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

async function waitReady(
  host: string,
  ports: number[],
  exited: Promise<void>,
  timeoutMs: number,
): Promise<'ready' | 'exited' | 'timeout'> {
  let gone = false;
  void exited.then(() => {
    gone = true;
  });
  const until = Date.now() + timeoutMs;
  const pending = new Set(ports);
  while (Date.now() < until) {
    if (gone) return 'exited';
    for (const p of [...pending]) if (await canConnect(host, p)) pending.delete(p);
    if (pending.size === 0) return gone ? 'exited' : 'ready';
    await new Promise((r) => setTimeout(r, 50));
  }
  return 'timeout';
}

async function terminate(child: ChildProcess, exited: Promise<void>, graceMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const timer = new Promise<'late'>((r) => setTimeout(() => r('late'), graceMs).unref());
  if ((await Promise.race([exited.then(() => 'done' as const), timer])) === 'late') {
    child.kill('SIGKILL');
    await exited;
  }
}

async function killPid(pid: number, graceMs: number): Promise<void> {
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return;
  }
  const until = Date.now() + graceMs;
  while (alive() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  if (alive()) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
}

function trim<V>(m: Map<string, V>, max: number): void {
  while (m.size > max) {
    const first = m.keys().next().value;
    if (first === undefined) return;
    m.delete(first);
  }
}

function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s.length > 0) out = out.split(s).join('[redacted]');
  return out;
}
