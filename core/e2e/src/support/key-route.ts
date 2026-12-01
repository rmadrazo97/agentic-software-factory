// v0.7 key route in the scenarios (plan-v0.7 3.1 to 3.5, §9): the canary keys (built by
// concatenation, so no fixture looks like a secret), the deployment block of a key-route service, and
// the `sandbox` harness host: the harness inside the step's own microVM, as the template runs it.
//
// The host plays the template's part the fakes cannot: `asf-lockdown` installs the run proxy's CA in
// the microVM (here a file beside the step's folders, named by `NODE_EXTRA_CA_CERTS`), and the pinned
// CLI honours the proxy variables by itself (here fake-claude, a Node script, is told to with
// `NODE_USE_ENV_PROXY`). Everything else of the launch is the harness's own plan.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ExecRes, type HarnessHost, type LaunchPlan, SandboxError, sandboxHarnessHost } from '@asf/seams';
import { type E2eRoute, OPENROUTER_MODEL, PIN } from './repo.js';
import type { ScriptedSandbox } from './sandbox.js';

/** The route's API key, as the owner would put it in the key file: a canary of the API-key form. */
export const ANTHROPIC_KEY = ['sk', 'ant', 'api03', `e2eCanary${'Q'.repeat(40)}`].join('-');
/** Route `openrouter`'s key form: `sk-or-v1-` and 64 lower-case hex digits. */
export const OPENROUTER_KEY = ['sk', 'or', 'v1', 'e2e0'.repeat(16)].join('-');
/** A subscription (OAuth) token's shape: never a key (model access invariant 1, inv-63). */
export const SUBSCRIPTION_TOKEN = ['sk', 'ant', 'oat01', 'y'.repeat(40)].join('-');

/** The canary key of a route. */
export function keyOf(route: Exclude<E2eRoute, 'seat'>): string {
  return route === 'openrouter' ? OPENROUTER_KEY : ANTHROPIC_KEY;
}

/** The model hosts the routes bind (the proxy's resolver maps them to the fake API, never to a real host). */
export const MODEL_HOSTS = { 'anthropic-api': 'api.anthropic.com', openrouter: 'openrouter.ai' } as const;
/**
 * The address the resolver table gives the model host. It must be public IPv4 (the proxy refuses a
 * private or reserved one, inv-48), so it is a real, routable address (not a documentation one):
 * the world's dialer maps it to the fake API on loopback, and no socket of the proxy ever goes to
 * it. Review fix W4: the harness and agent commands cannot go around the proxy either: a key-route
 * launch with no proxy variable is refused by the host, fake-claude refuses any non-loopback
 * connect (`no-direct-net.cjs`), and the scenarios' curl commands need `HTTPS_PROXY` set.
 */
export const MODEL_IP = '151.101.0.1';
/** The SDS name of the key (`deploy.modelKey.secretRef`, the route's rule). */
export const SECRET_REF = 'model-key';
/** Review fix W1: route `openrouter`'s own key's SDS name (`deploy.openrouterKey.secretRef`). */
export const OPENROUTER_SECRET_REF = 'openrouter-key';
/** The preload that refuses every non-loopback connect from fake-claude (review fix W4). */
export const NO_DIRECT_NET = fileURLToPath(new URL('./no-direct-net.cjs', import.meta.url));
/** How the fake OpenRouter names its one upstream (`upstream.answersAs`, spike OR-1). */
export const OPENROUTER_ANSWERS_AS = 'Anthropic';

/** Today as `YYYY-MM-DD` (the provider check's date: never older than 35 days). */
export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** What a person read in the provider console (3.4): the limit at the cap, a tier above it. */
export interface E2eModelAccount {
  spendLimitUsd: number;
  tierUsd: number;
  checkedOn: string;
  dedicated: boolean;
}

export function modelAccount(over: Partial<E2eModelAccount> = {}): E2eModelAccount {
  return { spendLimitUsd: 300, tierUsd: 500, checkedOn: today(), dedicated: true, ...over };
}

/** Route `openrouter`'s deployment config, every console line reading safe and both spikes passed. */
export function openRouterDeploy() {
  return {
    enabled: true as const,
    spikes: { or1: 'passed' as const, t1: 'passed' as const },
    model: OPENROUTER_MODEL,
    helperModels: [],
    upstream: { slug: 'anthropic', answersAs: OPENROUTER_ANSWERS_AS },
    secretRef: OPENROUTER_SECRET_REF,
    byok: { exclusive: true, includeInKeyLimit: true, includeInWorkspaceBudget: true },
    account: {
      training: 'off' as const,
      promptLogging: 'off' as const,
      responseCache: 'off' as const,
      zdr: false,
      checkedOn: today(),
    },
  };
}

/** `sha256:<hex>` of a file (the harness binary's digest, inv-66). */
export async function fileDigest(path: string): Promise<string> {
  return `sha256:${createHash('sha256')
    .update(await readFile(path))
    .digest('hex')}`;
}

/** The pin's digest in deployment config. */
export function digestsFor(digest: string): { digests: Record<string, string> } {
  return { digests: { [PIN]: digest } };
}

export interface SandboxHostCall {
  runId: string;
  stepId: string;
  argv: string[];
  env: Record<string, string>;
  files: string[];
}

/**
 * The `sandbox` harness host (3.5): the harness runs in the step's own microVM folder, through the
 * seams' in-sandbox bridge. `digest` hashes the binary the microVM would run (the fake harness's
 * file), read fresh each time, so a changed byte is seen (inv-66).
 */
export class ColocatedSandboxHost implements HarnessHost {
  readonly name = 'sandbox' as const;
  readonly holdsLogin = false;
  readonly execs: SandboxHostCall[] = [];
  readonly kills: { runId: string; stepId: string }[] = [];
  readonly digests: { runId: string; stepId: string }[] = [];
  /** The environment each launch ran with (the plan's, and the template's two additions). */
  readonly ran: { runId: string; stepId: string; env: Record<string, string> }[] = [];

  constructor(
    private readonly microVm: ScriptedSandbox,
    private readonly binPath: string,
  ) {}

  async digest(runId: string, stepId: string): Promise<string> {
    this.digests.push({ runId, stepId });
    return fileDigest(this.binPath);
  }

  async exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes> {
    this.execs.push({
      runId,
      stepId,
      argv: [...plan.argv],
      env: { ...plan.env },
      files: plan.files.map((f) => f.pathRel),
    });
    const h = (await this.microVm.list(runId)).find((x) => x.stepId === stepId);
    if (!h) throw new SandboxError('unknown-handle', 'no sandbox for that step');
    let env = plan.env;
    // Review fix W4: a key-route launch (the route's base URL) always goes through the run proxy.
    if (plan.env.ANTHROPIC_BASE_URL !== undefined && plan.env.HTTPS_PROXY === undefined)
      throw new Error('e2e: a key-route launch with no proxy variable is refused');
    if (plan.env.HTTPS_PROXY !== undefined) {
      // The template's part: the run's CA where the harness trusts it, and a Node client that reads
      // the proxy variables (the real CLI reads them itself).
      const created = this.microVm.creates.filter((c) => c.runId === runId && c.stepId === stepId).at(-1);
      const caPem = created?.proxy?.caPem ?? '';
      const caDir = join(this.microVm.inner.pathOf(h), 'asf-ca');
      await mkdir(caDir, { recursive: true });
      const caFile = join(caDir, 'proxy.crt');
      await writeFile(caFile, caPem, { mode: 0o644 });
      // Node's proxy agent tunnels plain HTTP with CONNECT too, which the door rule does not take (it
      // serves absolute-form `POST` only); so fake-claude reaches the MCP door on loopback directly
      // here (FakeSandbox closes no network anyway). Scenario (bm) proves the door through the proxy
      // with an absolute-form client; how the pinned CLI sends it is spike KR-2's (request V7-10b §5).
      env = {
        ...plan.env,
        NODE_EXTRA_CA_CERTS: caFile,
        NODE_USE_ENV_PROXY: '1',
        NODE_NO_WARNINGS: '1',
        NODE_OPTIONS: `--require ${NO_DIRECT_NET}`,
        NO_PROXY: '127.0.0.1,localhost',
        no_proxy: '127.0.0.1,localhost',
      };
    }
    this.ran.push({ runId, stepId, env: { ...env } });
    return sandboxHarnessHost(this.microVm, h, { holdsLogin: false }).exec(runId, stepId, { ...plan, env }, timeoutMs);
  }

  /**
   * What an agent command does in the live step's microVM: it runs there with the harness's own
   * environment (agent commands inherit it), in the worktree. For hostile scenarios (bm, bp).
   */
  async agentRuns(runId: string, argv: string[], timeoutMs = 20_000): Promise<ExecRes> {
    const launch = this.ran.filter((r) => r.runId === runId && r.env.HTTPS_PROXY !== undefined).at(-1);
    if (!launch) throw new Error('no key-route launch for that run');
    const h = (await this.microVm.list(runId)).find((x) => x.stepId === launch.stepId);
    if (!h) throw new Error('the step is not live');
    return this.microVm.inner.exec(h, { argv, env: launch.env, cwdRel: 'worktree', timeoutMs });
  }

  /** The harness is in the microVM: ending it is destroying the step's sandbox. */
  async kill(runId: string, stepId: string): Promise<void> {
    this.kills.push({ runId, stepId });
    for (const h of await this.microVm.list(runId)) if (h.stepId === stepId) await this.microVm.destroy(h);
  }
}
