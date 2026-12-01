# Request ahead-v06-egress (build-ahead for v0.6, from `packages/egress-envoy`)

For the coordinator to apply at v0.6 wave A (V6-0). Every shape below is already written in
`packages/egress-envoy/src/proposed-contract.ts`, and the package builds and tests against it. When it
lands, that file becomes re-exports and nothing else in the package changes.

## 1. `packages/seams/src/types.ts` (plan-v0.6 §5, unchanged from the plan)

```ts
export interface InjectRule { host: string; methods: string[]; pathPrefix: string; header: string; secretRef: string }
export interface EgressPlan { runId: string;
  sandbox: { mirrors: string[]; tunnels: string[]; open: boolean; inject: InjectRule[] };
  seat: { passThrough: string[] } | null }
export interface ProxyHandle { id: string; runId: string; sandbox: ProxySpec; seat: ProxySpec | null }
export interface Proxy {
  readonly adapter: string;
  start(plan: EgressPlan, secrets: Record<string, string>): Promise<ProxyHandle>;   // throws ProxyRefused
  stop(h: ProxyHandle): Promise<void>;
  list(runId?: string): Promise<ProxyHandle[]>;
  onExit(h: ProxyHandle, cb: () => void): void;
  denials(h: ProxyHandle): Promise<{ host: string; port: number; count: number }[]> }
```

## 2. `packages/seams/src/rules.ts` and `errors.ts` (new, ours)

```ts
export const EGRESS_PLAN_RULES = {
  badRunId: 'bad-run-id', badHost: 'bad-host', seatHostInSandbox: 'seat-host-in-sandbox',
  injectionOff: 'injection-off', injectHostNotAllowed: 'inject-host-not-allowed', badInjectRule: 'bad-inject-rule',
} as const;
export class ProxyRefused extends Error { constructor(readonly refusals: { rule: string; message: string }[]) }
```

## 3. `packages/api/src/states.ts` (plan-v0.6 §5)

```ts
export const INJECTION_MODE = 'off' as const;   // no config field, env or flag behind it (inv-54)
```

## 4. Workspace wiring (not contracts; files outside the package)

- `core/tsconfig.json`: add `{ "path": "./packages/egress-envoy" }` to `references` so root `tsc -b` builds it
  (it builds today with `tsc -b packages/egress-envoy`; Vitest, Biome and dependency-cruiser already pick it up).
- `core/.dependency-cruiser.cjs`: add `egress-envoy` to `ADAPTERS` (`'(sandbox-poc|harness-claude|forge-github|egress-envoy)'`),
  so it imports only seams and only `service/src/wiring.ts` imports it (plan §8 wave B rule "`proxy` ... import only
  `seams` and `api`"). The reference proxy is already kept out of wiring by the existing `not-to-test` rule: it lives
  under `src/testing/` and is exported only as `@asf/egress-envoy/testing`.
- `core/OWNERS`: owner of `packages/egress-envoy/**` (V6-4 for plan/render/schema/validate; V6-5 for `testing/`).

## 5. Naming (owner call)

The plan names this package `packages/proxy` (`src/{plan,render,schema,ca,envoy-runner,node-proxy,denials}`); the
build-ahead task named it `packages/egress-envoy`. Either rename the folder at wave A, or keep the name and put
V6-5's `ca.ts`, `envoy-runner.ts`, `denials.ts` here. Deviations from §3.3, each recorded in
`notes/ahead-v06-egress.md`: `renderEnvoy(plan, options)` takes the listener addresses and the run folder; the
access-log fields are `listener, authority, method, code, action, class` (Envoy has no operator for the authority's
port alone, so the denial reader splits `authority`).

## 6. Safety finding for spike S6 / wave D (not a contract change)

Envoy's dynamic forward proxy dials whatever DNS returns: the rendered config **cannot** refuse "a listed name
resolving to a private address" (inv-48 policy group). `NodeProxy` refuses it; real Envoy will fail that case unless
the KVM host drops the Envoy process's connections to private, link-local (metadata), loopback and CGNAT ranges
(e.g. nftables `meta skuid` on the Envoy user), or a filtering resolver is put in front of it. Proposed: add that
firewall to V6-5's `EnvoyRunner` deployment notes and to §11 "What stays manual", and keep the case in
`egressContract` so wave D fails until it holds.
