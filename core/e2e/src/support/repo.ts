// The owner's app repo for the scenarios: the three `.factory/` files of plan §9 (with setup's
// placeholders filled in), v0.3's `factory.lock` and `AGENTS.md` (start checks `lock`, `agents-md`), CODEOWNERS and a CI workflow that pass the CI credential check (§11),
// a protected harness config, and denied files (`dataBoundaries.deny`).
//
// plan-ofs WP8a: `support/ofs-repo.ts` writes the same repo with an OFS `.factory/` (`factory init
// --no-lock`, then each option below at its OFS home). These legacy generators stay the default until
// the service reads OFS trees (WP6b): `World` and every scenario that drives the service use them.
import type { Repo } from '@asf/api';

export const OWNER = { login: 'octo-owner', id: 1001 } as const;
export const STRANGER = { login: 'someone', id: 2002 } as const;
export const REPO: Repo = { owner: OWNER.login, name: 'my-app' };
export const APP = 'my-app';
export const PIN = '2.1.7';
/** v0.7: the tier's concrete model (a key route refuses anything else; `seat` ignores the form). */
export const MODEL_ID = 'claude-e2e-model-1';
/** v0.7: the same tier on route `openrouter`: a concrete `author/model` slug. */
export const OPENROUTER_MODEL = 'anthropic/claude-e2e-model-1';

/** v0.7: the route a scenario's model map selects. */
export type E2eRoute = 'seat' | 'anthropic-api' | 'openrouter';

/**
 * v0.7 (plan-v0.7 §8 V7-10): every scenario runs on a key route unless it names one; v0.6's seat
 * scenarios name `seat`. `ASF_E2E_ROUTE=seat` runs the whole suite on `seat` (a route name, never a key).
 */
export const E2E_ROUTE: E2eRoute = process.env.ASF_E2E_ROUTE === 'seat' ? 'seat' : 'anthropic-api';

/** v0.7: route-neutral v0.6 scenarios run on the default key route and still on `seat`. */
export const BOTH_ROUTES: readonly E2eRoute[] = E2E_ROUTE === 'seat' ? ['seat'] : [E2E_ROUTE, 'seat'];

/** v0.7: one price row (USD per million tokens, and the dearest single call). */
export interface E2ePriceRow {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  maxCallUsd: number;
}

/** v0.7: the scenarios' default price row (list prices of a mid tier; `maxCallUsd` ours). */
export const E2E_PRICE: E2ePriceRow = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 };

export interface FactoryOptions {
  timeoutMinutes?: number;
  maxOpenPRs?: number;
  /** A second app whose repo lives in another account (scenario g). */
  foreignApp?: Repo;
  /** v0.3: `.factory/factory.lock` (the world publishes the pack and writes it); absent: no lock. */
  lock?: string;
  /** v0.3: core pack policies listed after `local` (`core:<name>`, scenario am). */
  packPolicies?: string[];
  /** v0.3: `packs.core.git` (default the official `https://github.com/asf-packs/core`). */
  packUrl?: string;
  /** v0.5: `mergeTiers.approveMerge.require` (default `[factory/verify]`), e.g. with `code-health`. */
  require?: string[];
  /**
   * v0.5: a `mergeTiers.autoMerge` block, e.g. `docs/**` (§11: the owner's merged line). Decision
   * 68: `mode`, the switch (absent: report only).
   */
  autoMerge?: { paths: string[]; maxLines: number; require: string[]; mode?: 'report-only' | 'low-risk' };
  /** v0.5: `ceilings.tools: [raise]` (§13 call 8: absent allows no raise). */
  raiseTools?: boolean;
  /** v0.6: the default Runner's `sandbox` block (absent: the spec's defaults, vm and package-mirrors). */
  sandbox?: { isolation?: string; egress?: string; allowHosts?: string[] };
  /** v0.6: the local policy's `ceilings.{isolation, egress, allowHosts}` (absent: the built-in ones). */
  sandboxCeilings?: { isolation?: string; egress?: string; allowHosts?: string[] };
  /** v0.7: the route the model map selects (default `E2E_ROUTE`). */
  route?: E2eRoute;
  /** v0.7: `limits.maxTurns` (default 60; count mode's call cap is twice it). */
  maxTurns?: number;
  /** v0.7: `limits.maxBudgetUsd` on a key route (default 6, cost's Solo default). */
  maxBudgetUsd?: number;
  /** v0.7: the local policy's `ceilings.maxBudgetUsd` on a key route (default 10). */
  ceilingBudgetUsd?: number;
  /** v0.7: `monthlyBudgetUsd` on a key route (default 300, cost's Solo default; null: none, decision 59). */
  monthlyBudgetUsd?: number | null;
  /** v0.7: the tier's price row (default `E2E_PRICE`; null: no prices, decision 59). */
  price?: E2ePriceRow | null;
  /** v0.8 (3.5): `levels` from host teams (`'*'` or `@org/team` entries); absent: the owner alone acts. */
  levels?: { ship?: string[]; build?: string[]; propose?: string[] };
  /** v0.8 (3.6): `apps.my-app.triggers` (default `[request]`), e.g. with an event kind. */
  appTriggers?: string[];
  /** Decision 75: `apps.my-app.reviews` (absent: required, the default). */
  reviews?: 'required' | 'optional';
  /** Context auto-merge: the local policy's `context.autoMerge` (absent: not set, a person merges). */
  contextAutoMerge?: boolean;
  /** v0.8 (3.6): `runners.next`, the candidate runner replay measures (same pin, tier and limits). */
  nextRunner?: boolean;
  /** v0.8 (3.4, (ca)): no app yet; the factory's only app comes through onboarding. */
  noApps?: boolean;
  /** v0.8 agentic defence (VS-6): `packs.security` pinned beside core (the world publishes it). */
  securityPack?: boolean;
  /** v1.x TRG: scan lanes in `factory.yaml` (name → its one trigger and its agent). */
  scanLanes?: Record<string, { trigger: 'schedule' | 'alert'; agent: string }>;
  /** v1.x CHT (wave 2): `chat: { history }` in `factory.yaml` (decision 65); absent: no `chat` block. */
  chatHistory?: boolean;
  // ---- v1.x MAP (wave 2 wiring) ----
  /** The `factory.yaml` apps, as YAML flow lines under `apps:` (absent: `my-app: { repo: . }`). */
  mapApps?: string[];
  /** The local policy's `apps` entries, as YAML flow entries (absent: `my-app` with `appTriggers`). */
  mapPolicyApps?: string[];
  /** The local policy's `areas`, as YAML flow entries (absent: none). */
  mapAreas?: string[];
  // ---- v1.x NPR (wave 3 wiring) ----
  /** `packs.new-product` pinned beside core (the world publishes it). */
  newProductPack?: boolean;
}

const keyed = (o: FactoryOptions) => (o.route ?? E2E_ROUTE) !== 'seat';

/** A YAML flow map of the set fields (v0.6 sandbox blocks). */
function flowMap(o: Record<string, string | string[] | undefined>): string {
  const parts = Object.entries(o)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? list(v) : v}`);
  return `{ ${parts.join(', ')} }`;
}

export function factoryYaml(o: FactoryOptions = {}): string {
  const foreign = o.foreignApp
    ? `\n    their-app: { repo: https://github.com/${o.foreignApp.owner}/${o.foreignApp.name} }`
    : '';
  return `apiVersion: asf.dev/v1alpha1
kind: Factory
metadata: { name: owner }
spec:
  packs: { core: { git: ${o.packUrl ?? 'https://github.com/asf-packs/core'}, ref: v0.1.0 }${o.securityPack ? ', security: { git: https://github.com/asf-packs/security, ref: v0.1.0 }' : ''}${o.newProductPack ? ', new-product: { git: https://github.com/asf-packs/new-product, ref: v0.1.0 }' : ''} }
  policies: [${['local', ...(o.packPolicies ?? []).map((n) => `core:${n}`)].join(', ')}]
  runners:
    default:
      harness: { type: claude-code, version: "${PIN}" }
      model: tier/coding-mid
      limits: { maxTurns: ${o.maxTurns ?? 60}, timeoutMinutes: ${o.timeoutMinutes ?? 45}${keyed(o) ? `, maxBudgetUsd: ${o.maxBudgetUsd ?? 6}` : ''} }${o.sandbox ? `\n      sandbox: ${flowMap(o.sandbox)}` : ''}${o.nextRunner ? nextRunner(o) : ''}
  lanes:
    development: { triggers: [request], agent: core:implementer, intake: core:triage, maxOpenPRs: ${o.maxOpenPRs ?? 2} }
    attended: { triggers: [session], maxOpenPRs: 2 }${Object.entries(o.scanLanes ?? {})
      .map(([name, l]) => `\n    ${name}: { triggers: [${l.trigger}], agent: ${l.agent}, maxOpenPRs: 1 }`)
      .join('')}
  apps:${o.noApps ? ' {}' : o.mapApps ? o.mapApps.map((l) => `\n    ${l}`).join('') : `\n    my-app: { repo: . }${foreign}`}${o.chatHistory === undefined ? '' : `\n  chat: { history: ${o.chatHistory} }`}
`;
}

/** v0.8: `runners.next`, the default runner's twin (replay measures it beside `default`). */
function nextRunner(o: FactoryOptions): string {
  return `
    next:
      harness: { type: claude-code, version: "${PIN}" }
      model: tier/coding-mid
      limits: { maxTurns: ${o.maxTurns ?? 60}, timeoutMinutes: ${o.timeoutMinutes ?? 45}${keyed(o) ? `, maxBudgetUsd: ${o.maxBudgetUsd ?? 6}` : ''} }`;
}

/** v0.8: the policy's `levels` block (only the lists set). */
function levelsYaml(l: NonNullable<FactoryOptions['levels']>): string {
  const parts = (['ship', 'build', 'propose'] as const)
    .filter((k) => l[k] !== undefined)
    .map((k) => `${k}: ${JSON.stringify(l[k])}`);
  return `\n  levels: { ${parts.join(', ')} }`;
}

/** A YAML flow list; plain names stay plain (so the default policy is byte-for-byte v0.4's). */
const list = (xs: readonly string[]) =>
  `[${xs.map((x) => (/^[A-Za-z0-9._/-][A-Za-z0-9._/*-]*$/.test(x) ? x : JSON.stringify(x))).join(', ')}]`;

export function policyYaml(o: FactoryOptions = {}): string {
  const foreign = o.foreignApp ? ', their-app: { triggers: [request] }' : '';
  const auto = o.autoMerge
    ? `autoMerge: { paths: ${list(o.autoMerge.paths)}, maxLines: ${o.autoMerge.maxLines}, require: ${list(o.autoMerge.require)}${o.autoMerge.mode ? `, mode: ${o.autoMerge.mode}` : ''} }, `
    : '';
  const tools = o.raiseTools ? ', tools: [raise]' : '';
  const budget = keyed(o) ? `, maxBudgetUsd: ${o.ceilingBudgetUsd ?? 10}` : '';
  const sb = o.sandboxCeilings
    ? Object.entries(o.sandboxCeilings)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `, ${k}: ${Array.isArray(v) ? list(v) : v}`)
        .join('')
    : '';
  return `apiVersion: asf.dev/v1alpha1
kind: Policy
metadata: { name: local }
spec:
  apps: {${o.noApps ? '' : o.mapPolicyApps ? ` ${o.mapPolicyApps.join(', ')} ` : ` my-app: { triggers: ${list(o.appTriggers ?? ['request'])}${o.reviews ? `, reviews: ${o.reviews}` : ''} }${foreign} `}}
  mergeTiers: { ${auto}approveMerge: { maxLines: 200, require: ${list(o.require ?? ['factory/verify'])} } }
  ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: [tier/coding-mid]${budget}${tools}${sb} }
  dataBoundaries: { deny: [".env*", "secrets/**"] }${o.levels ? levelsYaml(o.levels) : ''}${o.mapAreas ? `\n  areas: [${o.mapAreas.join(', ')}]` : ''}${o.contextAutoMerge !== undefined ? `\n  context: { autoMerge: ${o.contextAutoMerge} }` : ''}
`;
}

/** The model map: `seat` (v0.1 to v0.6), or a key route with its prices and month (v0.7, 3.1 to 3.4). */
export function modelsYaml(o: FactoryOptions = {}): string {
  const route = o.route ?? E2E_ROUTE;
  if (route === 'seat') return `provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: ${MODEL_ID} }\n`;
  const model = route === 'openrouter' ? OPENROUTER_MODEL : MODEL_ID;
  const p = o.price === undefined ? E2E_PRICE : o.price;
  const row = p
    ? `{ input: ${p.input}, output: ${p.output}, cacheRead: ${p.cacheRead}, cacheWrite: ${p.cacheWrite}, maxCallUsd: ${p.maxCallUsd} }`
    : null;
  const month = o.monthlyBudgetUsd === undefined ? 300 : o.monthlyBudgetUsd;
  // Decision 59: prices and the monthly figure are optional with plan: api.
  return `provider: ${route === 'openrouter' ? 'openrouter' : 'anthropic'}
plan: api
tiers: { tier/coding-mid: ${model} }
${row ? `prices: { ${model}: ${row} }\n` : ''}${month === null ? '' : `monthlyBudgetUsd: ${month}\n`}`;
}

/** The default route's model map (scenario bi validates a tree with it). */
export const MODELS_YAML = modelsYaml();

/** A workflow inside the CI credential check's scope that passes every rule of §11.4. */
export const GOOD_WORKFLOW = `name: ci
on: [push, pull_request]
permissions: { contents: read }
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo ok
`;

/** The same workflow reading a repository secret: rule 4 fails (scenario h). */
export const SECRET_WORKFLOW = GOOD_WORKFLOW.replace(
  '      - run: echo ok',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not JS.
  '      - run: echo ${{ secrets.NPM_TOKEN }}',
);

/** Content of the protected harness config at the app commit (a step must not change it). */
export const CLAUDE_SETTINGS = '{ "permissions": { "deny": ["WebFetch"] } }\n';
export const DENIED = {
  '.env': 'DATABASE_PASSWORD=do-not-export\n',
  'secrets/deploy.key': 'not for the agent\n',
} as const;

export function appFiles(o: FactoryOptions = {}): Record<string, string> {
  return {
    '.factory/factory.yaml': factoryYaml(o),
    '.factory/policies/local.yaml': policyYaml(o),
    '.factory/models.yaml': modelsYaml(o),
    ...(o.lock ? { '.factory/factory.lock': o.lock } : {}),
    CODEOWNERS: `* @${OWNER.login}\n`,
    '.github/workflows/ci.yml': GOOD_WORKFLOW,
    '.claude/settings.json': CLAUDE_SETTINGS,
    'AGENTS.md': '# Agents\n\nRun `npm test` before you finish.\n',
    'README.md': '# my-app\n',
    'src/export.ts': 'export function exportAll(): string {\n  return "csv";\n}\n',
    ...DENIED,
  };
}
