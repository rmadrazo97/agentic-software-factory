// Decision 80 (`deploy.mode: local`): the latest version on the owner's own Mac (decision 79), on
// the Lima VM sandbox with open egress (decision 66), the seat route (decision 69), the owner's own
// repos and GitHub Issues on the owner's own repo (decision 47's scope). Pure checks; `main` and
// wiring refuse the start on any problem, and every v0.6+ check stays as it is in cloud mode.
//
// The fail-closed rule for client work: local mode starts only when `deploy.clientWork` is the
// literal `false` (absent is unknown, so refused), no `deploy.organisation` is set (an install on an
// organisation is a client install), `environment` is `local`, and every repo the install touches
// (the control repo, the tracker repo and, once a config is applied, each app's repo) is in the
// owner's own GitHub account. A run on any other repo is refused at its start too (`repo-not-owned`).
import {
  deployModeOf,
  type EffectiveConfig,
  LOCAL_MODE_PROTECTIONS_OFF,
  type LocalModeView,
  localModeView,
  MCP_PATH,
  routeOf,
} from '@asf/api';
import type { EgressPlan, Refusal } from '@asf/seams';
import type { EgressModule, EgressPlanRequest, ServiceConfig, ServiceLogger } from './context.js';

/** One reason local mode refuses to start: a rule code and fixed text (a field or app name, never a value). */
export interface LocalModeProblem {
  rule: string;
  message: string;
}

/** The refusal rules (each names its test case). */
export const LOCAL_MODE_RULES = {
  clientWork: 'local-client-work',
  organisation: 'local-organisation',
  environment: 'local-environment',
  keyRoute: 'local-key-route',
  cloudSandbox: 'local-cloud-sandbox',
  noTracker: 'local-no-tracker',
  trackerNotOwned: 'local-tracker-not-owned',
  controlRepoNotOwned: 'local-control-repo-not-owned',
  appNotOwned: 'local-app-not-owned',
  routeNotSeat: 'local-route-not-seat',
  // the run's egress plan in local mode
  modelRule: 'local-model-rule',
  harnessHost: 'local-harness-host',
  mcpRule: 'local-mcp-rule',
  appCredential: 'app-credential',
  appCredentialsUnknown: 'app-credentials-unknown',
} as const;
const R = LOCAL_MODE_RULES;

/** The deployment fields of a key route: local mode runs the seat route only (decision 69). */
const KEY_ROUTE_FIELDS = ['modelKey', 'openrouterKey', 'openrouter', 'modelAccount', 'meter', 'harness'] as const;
/** The cloud sandbox parts: local mode wires the Lima VM instead (decision 66). */
const CLOUD_SANDBOX_FIELDS = ['sandbox', 'proxy', 'seatBox'] as const;

/** True when the deployment names `mode: local`. */
export function isLocalMode(config: Pick<ServiceConfig, 'deploy'>): boolean {
  return deployModeOf(config.deploy) === 'local';
}

function sameLogin(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * What refuses a local-mode start, from `service.yaml` alone (empty in cloud mode, and when local
 * mode may start). Every problem at once, so the owner fixes the file in one pass.
 */
export function localModeStartProblems(
  config: Pick<ServiceConfig, 'deploy' | 'owner' | 'controlRepo' | 'environment'>,
): LocalModeProblem[] {
  const d = config.deploy;
  if (!d || deployModeOf(d) !== 'local') return [];
  const out: LocalModeProblem[] = [];
  if (d.clientWork !== false)
    out.push({
      rule: R.clientWork,
      message:
        d.clientWork === true
          ? 'deploy.clientWork is true: local mode is never for client work (decisions 47, 80)'
          : 'deploy.clientWork must be false: local mode is for the owner’s own work only, and an unstated value is refused (decisions 47, 80)',
    });
  if (d.organisation !== undefined)
    out.push({
      rule: R.organisation,
      message: 'deploy.organisation names a client organisation: local mode serves the owner’s own account only',
    });
  if (config.environment !== 'local')
    out.push({ rule: R.environment, message: `environment must be local in local mode (it is ${config.environment})` });
  const keyFields = KEY_ROUTE_FIELDS.filter((f) => d[f] !== undefined);
  if (keyFields.length > 0)
    out.push({
      rule: R.keyRoute,
      message: `local mode runs the seat route only (decision 69): remove ${keyFields.map((f) => `deploy.${f}`).join(', ')}`,
    });
  const cloudFields = CLOUD_SANDBOX_FIELDS.filter((f) => d[f] !== undefined && d[f] !== null);
  if (cloudFields.length > 0)
    out.push({
      rule: R.cloudSandbox,
      message: `local mode runs on the Lima VM (decision 66): remove ${cloudFields.map((f) => `deploy.${f}`).join(', ')}, or remove deploy.mode for a cloud install`,
    });
  if (!d.tracker)
    out.push({
      rule: R.noTracker,
      message: 'local mode needs deploy.tracker: GitHub Issues on a repo in the owner’s own account',
    });
  else if (!sameLogin(d.tracker.repo.owner, config.owner.login))
    out.push({ rule: R.trackerNotOwned, message: 'deploy.tracker.repo must be in the owner’s own account' });
  if (!sameLogin(config.controlRepo.owner, config.owner.login))
    out.push({ rule: R.controlRepoNotOwned, message: 'controlRepo must be in the owner’s own account' });
  return out;
}

/**
 * What refuses a local-mode start once a config is applied: an app whose repo is outside the owner's
 * own account (possibly client work), or a model map that selects a key route. Empty in cloud mode.
 */
export function localModeAppProblems(
  config: Pick<ServiceConfig, 'deploy' | 'owner'>,
  applied: Pick<EffectiveConfig, 'apps' | 'models'>,
): LocalModeProblem[] {
  if (!isLocalMode(config)) return [];
  const out: LocalModeProblem[] = [];
  for (const [name, app] of Object.entries(applied.apps).sort(([a], [b]) => a.localeCompare(b))) {
    if (!sameLogin(app.repo.owner, config.owner.login))
      out.push({
        rule: R.appNotOwned,
        message: `app ${name}: its repo is not in the owner’s own account (local mode never runs client work)`,
      });
  }
  const route = routeOf(applied.models.provider, applied.models.plan);
  if (route !== 'seat')
    out.push({
      rule: R.routeNotSeat,
      message: `the model map selects route ${route ?? 'unknown'}; local mode runs the seat route only (decision 69)`,
    });
  return out;
}

/** The start refusal's text: `local mode: <problem>; <problem>`. */
export function localModeRefusal(problems: readonly LocalModeProblem[]): string {
  return `local mode: ${problems.map((p) => p.message).join('; ')}`;
}

/** Health, `status` and the digest in local mode; null in cloud mode. */
export function localModeViewOf(config: Pick<ServiceConfig, 'deploy'>): LocalModeView | null {
  return isLocalMode(config) ? localModeView() : null;
}

/**
 * The start-up line (codes only, invariant 15): local mode is on, on the seat route, and which
 * protections are off (no microVM, open egress, the login beside agent commands).
 */
export function logLocalMode(log: ServiceLogger): void {
  log.warn('startup.local_mode', {
    mode: 'local',
    route: 'seat',
    microVm: false,
    egressProxy: false,
    loginSeparated: false,
    protectionsOff: LOCAL_MODE_PROTECTIONS_OFF.join(','),
  });
}

/**
 * Decision 80: the run's egress plan in local mode. The Lima VM's egress is open (decision 66) and
 * no proxy enforces anything, so the plan says exactly that (`open: true`, nothing listed); it is
 * the run's record, handed to the open-local proxy. Draft decision 85: the harness runs on the
 * `sandbox` host in the VM step folder (built-in tools), so a step with a run token carries the MCP
 * door rule; it is kept on the plan as asked (the executor checks it), and the door is reached
 * through the runner's ssh forward of `ports.mcp`, never through a proxy. What open egress still
 * never carries is refused: a key route's model rule (seat route only, decision 69), any harness
 * host but `sandbox` (local mode wires no `seat-box` host), a malformed MCP rule, and any app
 * credential, or an unknown list (security 4's credential half, inv-52). Nothing is ever injected.
 */
export function localEgressPlan(
  i: Pick<EgressPlanRequest, 'runId' | 'route' | 'appCredentials' | 'mcp'>,
): EgressPlan | Refusal[] {
  const out: Refusal[] = [];
  if (i.route?.model) out.push({ rule: R.modelRule, message: 'local mode runs the seat route only: no model rule' });
  if (i.route?.harnessHost !== 'sandbox')
    out.push({ rule: R.harnessHost, message: 'local mode runs the harness on the sandbox host in the Lima VM' });
  const mcp = i.mcp ?? null;
  if (mcp !== null && !(Number.isSafeInteger(mcp.port) && mcp.port > 0 && mcp.path === MCP_PATH))
    out.push({ rule: R.mcpRule, message: 'the MCP door rule is not the door’s port and path' });
  if (!Array.isArray(i.appCredentials))
    out.push({
      rule: R.appCredentialsUnknown,
      message: 'open egress is refused while the app credentials are unknown',
    });
  else if (i.appCredentials.length > 0)
    out.push({ rule: R.appCredential, message: 'open egress is refused while the app lists a credential' });
  if (out.length > 0) return out;
  return {
    runId: i.runId,
    sandbox: { mirrors: [], tunnels: [], open: true, inject: [] },
    seat: null,
    ...(mcp !== null ? { mcp: { port: mcp.port, path: mcp.path } } : {}),
  };
}

/** The egress module in local mode: `plan` is `localEgressPlan`; `collect` is the module's own. */
export function localEgress(real: EgressModule): EgressModule {
  return { plan: (i) => localEgressPlan(i), collect: (h, runId) => real.collect(h, runId) };
}
