// E2bSandbox: the `Sandbox` seam on E2B Embed microVMs (plan-v0.6 §3.2, V6-3). Delivers `vm`.
//
// The microVM holds no credential: the E2B API key stays in the client (control plane only),
// envd's access token stays in this process's memory, the proxy URL carries none (refused), and
// every command runs under `env -i` with exactly the caller's environment. Its only way out is
// the run's proxy: E2B's network settings (internet off, one allowed address) plus the template's
// root-only firewall (that address and port), then a probe from inside must fail to reach the
// host, the metadata address and public addresses, or `create` refuses (`host-reachable`).
import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  EXEC_STDERR_CAP_BYTES,
  EXEC_STDOUT_CAP_BYTES,
  type ExecReq,
  type ExecRes,
  type ProxySpec,
  type Refusal,
  SANDBOX_CREATE_RULES,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  SandboxRefused,
  STEP_DIRS,
  WORKTREE_TAR_CAPS,
} from '@asf/seams';
import {
  buildCreateRequest,
  checkInboundTar,
  checkProxy,
  checkTemplate,
  ENV_NAME_RE,
  ID_RE,
  kvmUsable,
  type ProxyTarget,
  relSegments,
  validPort,
} from './checks.js';
import {
  E2bApiError,
  type E2bClient,
  type E2bCreated,
  type E2bOwnerTag,
  type EnvdConn,
  type VmUser,
} from './client.js';
import {
  COLLECT,
  DEFAULT_HOST_PROBE_PORTS,
  DEFAULT_PROBES,
  GET,
  IO_DIR,
  KILL_ALL,
  LOCKDOWN_BIN,
  PROBE,
  PROBE_DONE,
  PROBE_PROXY_OK,
  PUT,
  PUT_EXIT,
  SCRIPT_ENV,
  STEP_ROOT,
  WRAP,
} from './vm.js';

/**
 * What this adapter delivers (plan-v0.6 §3.2, §3.6): a microVM (`vm`) or nothing. Direct egress
 * from the microVM is none; the only way out is the run's proxy, whose plan sets the run's egress
 * (`package-mirrors` at most without the `open` gate), so it is declared as `package-mirrors`.
 */
export const E2B_DELIVERS = { isolation: 'vm', egress: 'package-mirrors' } as const;

export const E2B_ADAPTER = 'e2b';

/**
 * Refusals of this adapter that name a host setting, beside the seam's `SANDBOX_CREATE_RULES`.
 * `factory status` shows them as the VM probe's rule (core/README.md §8.2).
 */
export const E2B_CREATE_RULES = {
  /** E2B's own lifetime limit (1 h as installed) is below the lifetime asked for. */
  lifetimeLimit: 'e2b-lifetime-limit',
  /** The microVM cannot reach its proxy: E2B blocks private addresses it was not told to allow. */
  proxyUnreachable: 'e2b-proxy-unreachable',
  /** The lockdown found a way from the run user to root still open. */
  guestRoot: 'e2b-guest-root',
} as const;

/** `asf-lockdown`'s exit code when its own check of the VM fails. */
const LOCKDOWN_REFUSED = 4;

export interface E2bSandboxOptions {
  client: E2bClient;
  /** The template every sandbox starts from (built from `template/`). */
  templateId: string;
  /** The template build pinned in deployment config (`DeployConfig.sandbox.templateDigest`). */
  templateDigest: string;
  /** Seconds E2B keeps a sandbox alive on its own: the backstop when `destroy` never comes. Default 4 h. */
  lifetimeS?: number;
  /**
   * How long `create` waits, in all, while E2B answers 503 (no room for a microVM yet). Default
   * 60 s. The step's clock already runs, so what is waited here is taken from its command.
   */
  capacityWaitMs?: number;
  /** Default: `kvmUsable('/dev/kvm')`. */
  checkKvm?: () => Promise<boolean>;
  /** `host:port` targets the in-VM probe must fail to reach. Default `DEFAULT_PROBES`. */
  probes?: readonly { host: string; port: number }[];
  /**
   * Ports tried on the KVM host (the VM's gateway) and on the proxy's address (its own port
   * excepted). `seatPort` is always added. Default `DEFAULT_HOST_PROBE_PORTS`.
   */
  hostProbePorts?: readonly number[];
  /**
   * The seat listener's fixed port (`DeployConfig.proxy.seatPort`, plan-v0.6 §3.1). A proxy on it
   * is refused (`seat-listener`), and the in-VM probe must fail to reach it on the proxy's
   * address and on the gateway (inv-48).
   */
  seatPort?: number;
  /** How long past `timeoutMs + 5 s` (the in-VM `timeout -k 5`) the adapter waits before killing. Default 15 s. */
  execGraceMs?: number;
  /** Time limit of the adapter's own in-VM scripts (put, get, probe, kill). Default 120 s. */
  opTimeoutMs?: number;
  /**
   * Which sandboxes this instance makes and lists (`metadata.asf`, review m7): the service's are
   * `v1` (the default); the conformance suite's `conformance`, so the service's reaper never
   * takes them for orphans while the suite runs on the same host.
   */
  owner?: E2bOwnerTag;
}

interface Live {
  handle: SandboxHandle;
  conn: EnvdConn;
  destroyed: boolean;
  running: Set<AbortController>;
}

interface RunResult {
  /** Null when the process did not exit on its own (signal, watchdog, destroyed). */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  elapsedMs: number;
  watchdog: boolean;
}

export class E2bSandbox implements Sandbox {
  readonly adapter = E2B_ADAPTER;
  private readonly live = new Map<string, Live>();
  private readonly client: E2bClient;
  private readonly lifetimeS: number;
  private readonly checkKvm: () => Promise<boolean>;
  private readonly execGraceMs: number;
  private readonly opTimeoutMs: number;
  private readonly capacityWaitMs: number;
  private readonly hostProbePorts: readonly number[];
  private readonly owner: E2bOwnerTag;

  constructor(private readonly o: E2bSandboxOptions) {
    this.client = o.client;
    if (o.owner !== undefined && o.owner !== 'v1' && o.owner !== 'conformance') throw new TypeError('owner');
    this.owner = o.owner ?? 'v1';
    const ports = [...(o.hostProbePorts ?? DEFAULT_HOST_PROBE_PORTS)];
    if (o.seatPort !== undefined) ports.push(o.seatPort);
    this.hostProbePorts = [...new Set(ports.map((p) => validPort(p, 'a probe port')))];
    this.lifetimeS = o.lifetimeS ?? 4 * 3600;
    this.checkKvm = o.checkKvm ?? (() => kvmUsable());
    this.execGraceMs = o.execGraceMs ?? 15_000;
    this.opTimeoutMs = o.opTimeoutMs ?? 120_000;
    this.capacityWaitMs = o.capacityWaitMs ?? 60_000;
  }

  delivers(): { isolation: 'vm'; egress: 'package-mirrors' } {
    return { ...E2B_DELIVERS };
  }

  async create(
    runId: string,
    stepId: string,
    opts: { image?: string; size?: string; proxy?: ProxySpec },
  ): Promise<SandboxHandle> {
    if (!ID_RE.test(runId) || !ID_RE.test(stepId)) throw new SandboxError('internal', 'ids must match [A-Za-z0-9-]+');

    // Fail-closed checks, all reported in one refusal, before any microVM exists.
    const refusals: Refusal[] = [];
    if (!(await this.checkKvm().catch(() => false))) {
      refusals.push({
        rule: SANDBOX_CREATE_RULES.isolationUnavailable,
        message: 'no usable /dev/kvm: a microVM cannot start',
      });
    }
    const proxy = checkProxy(opts.proxy, this.o.seatPort);
    if ('refusal' in proxy) refusals.push(proxy.refusal);
    let templates: Awaited<ReturnType<E2bClient['listTemplates']>>;
    try {
      templates = await this.client.listTemplates();
    } catch (err) {
      throw toSandboxError(err, 'template lookup failed');
    }
    const t = checkTemplate(templates, this.o, opts.image);
    if (t) refusals.push(t);
    if (refusals.length > 0 || 'refusal' in proxy) throw new SandboxRefused(refusals);

    const created = await this.createVm(runId, stepId, proxy.target);
    const handle: SandboxHandle = { id: created.sandboxID, runId, stepId };
    if (!ID_RE.test(created.sandboxID)) {
      await this.client.killSandbox(created.sandboxID).catch(() => {});
      throw new SandboxError('internal', 'e2b returned a malformed sandbox id');
    }
    const live: Live = {
      handle,
      conn: { sandboxId: created.sandboxID, accessToken: created.envdAccessToken, domain: created.domain },
      destroyed: false,
      running: new Set(),
    };
    this.live.set(handle.id, live);
    try {
      await this.lockdown(live, proxy.target);
      const probed = await this.probe(live, proxy.target);
      if (probed !== null && probed.reached.length > 0) {
        throw new SandboxRefused([
          {
            rule: SANDBOX_CREATE_RULES.hostReachable,
            message: `the microVM reached ${probed.reached.length} destination(s) outside its proxy`,
          },
        ]);
      }
      if (probed === null) {
        throw new SandboxRefused([
          { rule: SANDBOX_CREATE_RULES.hostReachable, message: 'the in-VM network probe did not finish' },
        ]);
      }
      if (!probed.proxy) {
        throw new SandboxRefused([
          {
            rule: E2B_CREATE_RULES.proxyUnreachable,
            message:
              'the microVM cannot reach its proxy: E2B blocks private addresses until ALLOW_SANDBOX_INTERNAL_CIDRS names deploy.proxy.listenHost as a /32 (core/README.md §8.2)',
          },
        ]);
      }
      const mk = await this.script(live, '/bin/sh', [
        '-c',
        'mkdir -p -m 700 -- "$1" "$2"',
        'asf',
        `${STEP_ROOT}/${STEP_DIRS.worktree}`,
        IO_DIR,
      ]);
      if (mk.exitCode !== 0) throw new SandboxError('internal', 'step folder setup failed');
    } catch (err) {
      await this.destroyFailed(handle);
      throw err instanceof SandboxRefused ? err : toSandboxError(err, 'sandbox setup failed');
    }
    return handle;
  }

  /**
   * One microVM of this step. A 503 (no room yet) is asked again for up to `capacityWaitMs`, and
   * only once this step is seen to hold no microVM: an answer of 503 does not prove none was made.
   */
  private async createVm(runId: string, stepId: string, proxy: ProxyTarget): Promise<E2bCreated> {
    const req = buildCreateRequest({
      templateId: this.o.templateId,
      lifetimeS: this.lifetimeS,
      runId,
      stepId,
      proxy,
      owner: this.owner,
    });
    const until = Date.now() + this.capacityWaitMs;
    for (let tries = 1, pause = 1_000; ; tries += 1, pause = Math.min(pause * 2, 8_000)) {
      let created: E2bCreated;
      try {
        created = await this.client.createSandbox(req);
      } catch (err) {
        // A create that failed or timed out may still have made a VM: find it by metadata and kill it.
        const none = await this.killByMetadata(runId, stepId);
        if (err instanceof E2bApiError && err.reason === 'lifetime-limit') {
          throw new SandboxRefused([
            {
              rule: E2B_CREATE_RULES.lifetimeLimit,
              message: `E2B refuses a microVM lifetime of ${this.lifetimeS} s: raise its max_length_hours (core/README.md §8.2)`,
            },
          ]);
        }
        const full = err instanceof E2bApiError && err.status === 503;
        if (!full || !none || Date.now() + pause > until) throw toSandboxError(err, 'sandbox create failed');
        await sleep(pause);
        continue;
      }
      // One made by an earlier try may show up only now.
      if (tries > 1 && !(await this.killByMetadata(runId, stepId, created.sandboxID))) {
        await this.client.killSandbox(created.sandboxID).catch(() => {});
        throw new SandboxError('transport', 'could not confirm that the step holds one microVM');
      }
      return created;
    }
  }

  /** Ends a microVM whose setup failed; tried again, since nothing else would before the reaper. */
  private async destroyFailed(h: SandboxHandle): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      if (i > 0) await sleep(1_000);
      try {
        await this.destroy(h);
        return;
      } catch {
        // Still listed by its metadata: the reaper ends it.
      }
    }
  }

  /** The template's root-only lockdown: CA, no resolver, firewall to the proxy's address and port. */
  private async lockdown(live: Live, proxy: ProxyTarget): Promise<void> {
    const ca = Buffer.from(proxy.caPem).toString('base64');
    const r = await this.run(live, {
      cmd: LOCKDOWN_BIN,
      args: [proxy.ip, String(proxy.port), ca],
      cwd: '/',
      user: 'root',
      limitMs: this.opTimeoutMs,
    });
    if (r.exitCode === LOCKDOWN_REFUSED) {
      throw new SandboxRefused([
        {
          rule: E2B_CREATE_RULES.guestRoot,
          message: 'the microVM leaves its run user a way to root: rebuild the template',
        },
      ]);
    }
    if (r.exitCode !== 0) throw new SandboxError('internal', `in-VM lockdown failed (exit ${r.exitCode ?? 'none'})`);
  }

  /**
   * Destinations the VM reached that it must not, and whether its proxy answers; null when the
   * probe did not finish (refused too).
   */
  private async probe(live: Live, proxy: ProxyTarget): Promise<{ reached: string[]; proxy: boolean } | null> {
    const ports = this.hostProbePorts;
    const targets = (this.o.probes ?? DEFAULT_PROBES).map((p) => `${p.host}:${p.port}`);
    for (const p of ports) if (p !== proxy.port) targets.push(`${proxy.ip}:${p}`);
    const allowed = `${proxy.ip}:${proxy.port}`;
    const r = await this.script(live, '/bin/bash', ['-c', PROBE, 'asf', ports.join(' '), allowed, ...targets]);
    const lines = r.stdout.split('\n').filter(Boolean);
    if (r.exitCode !== 0 || lines[lines.length - 1] !== PROBE_DONE) return null;
    return { reached: lines.filter((l) => l.startsWith('reachable ')), proxy: lines.includes(PROBE_PROXY_OK) };
  }

  private get(h: SandboxHandle): Live {
    const l = this.live.get(h.id);
    if (!l || l.destroyed) throw new SandboxError('unknown-handle', 'unknown or destroyed sandbox');
    return l;
  }

  async putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void> {
    const live = this.get(h);
    const segs = relSegments(destRel);
    if (!segs) throw new SandboxError('bad-tar', 'unsafe destination folder');
    const data = await readCapped(tar, WORKTREE_TAR_CAPS.maxTotalBytes + 64 * 1024 * 1024);
    const bad = await checkInboundTar(data);
    if (bad) throw new SandboxError('bad-tar', bad);
    const file = `${IO_DIR}/put-${randomBytes(8).toString('hex')}.tar`;
    try {
      await this.client.uploadFile(live.conn, file, 'asf', data);
    } catch (err) {
      await this.killAll(live, [file]).catch(() => {});
      throw toSandboxError(err, 'tar upload failed');
    }
    const sha = createHash('sha256').update(data).digest('hex');
    const init = destRel === STEP_DIRS.worktree ? '1' : '0';
    const r = await this.script(live, '/bin/sh', ['-c', PUT, 'asf', file, `${STEP_ROOT}/${segs.join('/')}`, sha, init]);
    await this.killAll(live, [file]);
    if (r.exitCode === PUT_EXIT.checksum)
      throw new SandboxError('transport', 'tar arrived incomplete; nothing extracted');
    if (r.exitCode === PUT_EXIT.extract) throw new SandboxError('bad-tar', 'tar extraction failed in the sandbox');
    if (r.exitCode !== 0) throw new SandboxError('internal', 'worktree setup failed in the sandbox');
  }

  async exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    const live = this.get(h);
    if (req.argv.length === 0 || req.argv.some((a) => a.includes('\0'))) {
      throw new SandboxError('internal', 'argv must be non-empty and NUL-free');
    }
    const segs = relSegments(req.cwdRel);
    if (!segs) throw new SandboxError('internal', 'unsafe cwd');
    const pairs: string[] = [];
    for (const [k, v] of Object.entries(req.env)) {
      if (!ENV_NAME_RE.test(k) || v.includes('\0')) throw new SandboxError('internal', 'bad environment variable');
      pairs.push(`${k}=${v}`);
    }
    if (!Number.isFinite(req.timeoutMs) || req.timeoutMs <= 0) throw new SandboxError('internal', 'bad timeout');

    const tag = randomBytes(8).toString('hex');
    const outFile = `${IO_DIR}/out-${tag}`;
    const errFile = `${IO_DIR}/err-${tag}`;
    let stdinFile = '/dev/null';
    const cleanup: string[] = [];
    if (req.stdin !== undefined) {
      stdinFile = `${IO_DIR}/in-${tag}`;
      cleanup.push(stdinFile);
      try {
        await this.client.uploadFile(live.conn, stdinFile, 'asf', Buffer.from(req.stdin));
      } catch (err) {
        throw toSandboxError(err, 'stdin upload failed');
      }
    }
    const secs = (Math.max(1, req.timeoutMs) / 1000).toFixed(3);
    const r = await this.run(live, {
      cmd: '/bin/sh',
      args: [
        '-c',
        WRAP,
        'sh',
        stdinFile,
        outFile,
        errFile,
        '/usr/bin/env',
        '-i',
        ...pairs,
        '/usr/bin/timeout',
        '-k',
        '5',
        secs,
        ...req.argv,
      ],
      cwd: `${STEP_ROOT}/${segs.join('/')}`,
      user: 'asf',
      limitMs: req.timeoutMs + 5_000 + this.execGraceMs,
    });
    const timedOut =
      r.watchdog || (r.elapsedMs >= req.timeoutMs && (r.exitCode === 124 || r.exitCode === 137 || r.exitCode === null));
    if (live.destroyed) return { exitCode: null, stdout: '', stderr: '', timedOut };
    // Every run-user process is killed before the output is read (the seam's per-exec invariant).
    const c = await this.script(live, '/bin/sh', [
      '-c',
      COLLECT,
      'asf',
      String(EXEC_STDOUT_CAP_BYTES),
      String(EXEC_STDERR_CAP_BYTES),
      outFile,
      errFile,
      ...cleanup,
    ]);
    if (c.exitCode !== 0 && !live.destroyed)
      throw new SandboxError('internal', 'could not end the run user’s processes');
    return { exitCode: timedOut ? null : r.exitCode, stdout: c.stdout, stderr: c.stderr, timedOut };
  }

  async getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable> {
    const live = this.get(h);
    const segs = relSegments(what.srcRel);
    if (what.kind !== 'worktree' || !segs) throw new SandboxError('internal', 'unsafe source folder');
    const out = `${IO_DIR}/get-${randomBytes(8).toString('hex')}.tar`;
    const r = await this.script(live, '/bin/sh', ['-c', GET, 'asf', `${STEP_ROOT}/${segs.join('/')}`, out]);
    if (r.exitCode !== 0) {
      await this.killAll(live, [out, `${out}.list`]);
      throw new SandboxError('internal', 'worktree export failed in the sandbox');
    }
    let data: Buffer;
    try {
      data = await this.client.downloadFile(live.conn, out, 'asf', WORKTREE_TAR_CAPS.maxTotalBytes + 64 * 1024 * 1024);
    } catch (err) {
      await this.killAll(live, [out]).catch(() => {});
      if (err instanceof E2bApiError && err.status === 413)
        throw new SandboxError('bad-tar', 'worktree tar over the cap');
      throw toSandboxError(err, 'worktree download failed');
    }
    await this.killAll(live, [out]);
    return Readable.from([data]);
  }

  async destroy(h: SandboxHandle): Promise<void> {
    const live = this.live.get(h.id);
    if (live) live.destroyed = true;
    try {
      await this.client.killSandbox(h.id);
    } catch (err) {
      // Stays listed (and `destroyed`, so no verb runs on it): a retry or the reaper ends it.
      throw toSandboxError(err, 'sandbox destroy failed');
    }
    if (live) {
      for (const c of live.running) c.abort();
      this.live.delete(h.id);
    }
  }

  async list(runId?: string): Promise<SandboxHandle[]> {
    let found: Awaited<ReturnType<E2bClient['listSandboxes']>>;
    try {
      found = await this.client.listSandboxes({ asf: this.owner, ...(runId !== undefined ? { asfRunId: runId } : {}) });
    } catch (err) {
      throw toSandboxError(err, 'sandbox list failed');
    }
    // The server's filter is not trusted: only sandboxes this adapter marked, of the asked run.
    return found
      .filter((s) => s.metadata.asf === this.owner && (runId === undefined || s.metadata.asfRunId === runId))
      .map((s) => ({ id: s.sandboxID, runId: s.metadata.asfRunId ?? '', stepId: s.metadata.asfStepId ?? '' }))
      .filter((x) => ID_RE.test(x.id) && ID_RE.test(x.runId) && ID_RE.test(x.stepId));
  }

  /** Kills this step's microVMs but `keep`; true only when none of them is left for sure. */
  private async killByMetadata(runId: string, stepId: string, keep?: string): Promise<boolean> {
    let none = true;
    try {
      const found = await this.client.listSandboxes({ asf: this.owner, asfRunId: runId, asfStepId: stepId });
      for (const s of found) {
        if (s.sandboxID === keep) continue;
        if (s.metadata.asf === this.owner && s.metadata.asfRunId === runId && s.metadata.asfStepId === stepId) {
          await this.client.killSandbox(s.sandboxID).catch(() => {
            none = false;
          });
        }
      }
    } catch {
      // The reaper lists by metadata too.
      return false;
    }
    return none;
  }

  /** Kills every run-user process (the seam's per-exec invariant) and removes transfer files. */
  private async killAll(live: Live, files: string[]): Promise<void> {
    if (live.destroyed) return;
    const r = await this.script(live, '/bin/sh', ['-c', KILL_ALL, 'asf', ...files]);
    if (r.exitCode !== 0 && !live.destroyed)
      throw new SandboxError('internal', 'could not end the run user’s processes');
  }

  /** One of the adapter's own scripts, as the run user, with `SCRIPT_ENV` exactly. */
  private script(live: Live, shell: string, args: string[]): Promise<RunResult> {
    const env = Object.entries(SCRIPT_ENV).map(([k, v]) => `${k}=${v}`);
    return this.run(live, {
      cmd: '/usr/bin/env',
      args: ['-i', ...env, shell, ...args],
      cwd: '/',
      user: 'asf',
      limitMs: this.opTimeoutMs,
    });
  }

  /** Starts one process through envd and collects its output under the seam's caps. */
  private async run(
    live: Live,
    p: { cmd: string; args: string[]; cwd: string; user: VmUser; limitMs: number },
  ): Promise<RunResult> {
    if (live.destroyed) throw new SandboxError('unknown-handle', 'unknown or destroyed sandbox');
    const ac = new AbortController();
    live.running.add(ac);
    const out = new Capped(EXEC_STDOUT_CAP_BYTES);
    const err = new Capped(EXEC_STDERR_CAP_BYTES);
    const t0 = Date.now();
    let pid: number | null = null;
    let watchdog = false;
    const timer = setTimeout(() => {
      watchdog = true;
      if (pid !== null) this.client.signalProcess(live.conn, pid, 'SIGKILL').catch(() => {});
      ac.abort();
    }, p.limitMs);
    try {
      for await (const ev of this.client.startProcess(
        live.conn,
        { cmd: p.cmd, args: p.args, envs: {}, cwd: p.cwd, user: p.user },
        ac.signal,
      )) {
        if (ev.type === 'start') pid = ev.pid;
        else if (ev.type === 'stdout') out.push(ev.data);
        else if (ev.type === 'stderr') err.push(ev.data);
        else {
          return {
            exitCode: ev.exited ? ev.exitCode : null,
            stdout: out.text(),
            stderr: err.text(),
            elapsedMs: Date.now() - t0,
            watchdog: false,
          };
        }
      }
      throw new E2bApiError(0, 'process stream');
    } catch (e) {
      if (watchdog || live.destroyed) {
        return { exitCode: null, stdout: out.text(), stderr: err.text(), elapsedMs: Date.now() - t0, watchdog };
      }
      throw toSandboxError(e, 'lost the sandbox while a command ran');
    } finally {
      clearTimeout(timer);
      live.running.delete(ac);
    }
  }
}

function toSandboxError(err: unknown, message: string): Error {
  if (err instanceof SandboxError || err instanceof SandboxRefused) return err;
  if (err instanceof E2bApiError) return new SandboxError('transport', message);
  return new SandboxError('internal', message);
}

async function readCapped(s: Readable, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const c of s) {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c as string);
      size += b.length;
      if (size > max) throw new SandboxError('bad-tar', 'tar over the cap');
      chunks.push(b);
    }
  } catch (err) {
    if (err instanceof SandboxError) throw err;
    throw new SandboxError('bad-tar', 'tar stream failed');
  }
  return Buffer.concat(chunks);
}

/** Byte-capped output, cut on a UTF-8 boundary so the cap holds after decoding. */
class Capped {
  private readonly chunks: Buffer[] = [];
  private size = 0;
  constructor(private readonly cap: number) {}
  push(c: Buffer): void {
    if (this.size >= this.cap) return;
    const take = c.subarray(0, this.cap - this.size);
    this.chunks.push(take);
    this.size += take.length;
  }
  text(): string {
    let buf = Buffer.concat(this.chunks);
    let s = buf.toString('utf8');
    while (Buffer.byteLength(s) > this.cap) {
      buf = buf.subarray(0, buf.length - 1);
      s = buf.toString('utf8');
    }
    return s;
  }
}
