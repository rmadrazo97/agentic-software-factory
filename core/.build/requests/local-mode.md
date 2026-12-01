# Request: local-mode (decision 80) — the sandbox gate's local branch

**Owner of the file:** `core/packages/service/src/gates/**` (security agents' area this wave; I did not edit it).

## What and why

Decision 80 (`deploy.mode: local`) runs the Lima VM (`poc-vm`, open egress, decision 66) behind the
open-local proxy. Everything else is built and green (wiring, start checks, health/status/digest,
`localModeParts`, the egress plan in local mode via `wiring.ts`). The one blocker is
`sandboxStartGate` (called directly by `run/executor.ts` and `run/checks.ts`): it refuses every local
step (`no-sandbox-adapter`, `delivered-below-runner`, `egress-not-enforced`, `no-proxy-config`).

The change adds a **local-only** branch. Cloud mode (mode absent or `cloud`) is byte-for-byte the
same path; the limits-over-ceiling block is only moved into a helper used by both branches.

Local branch, in short:
- `deploy.mode === 'local'` → `localGateRefusals(i)`; `deploy.sandbox`/`deploy.proxy` are not read.
- delivered must be exactly `{ isolation: 'poc-vm', egress: 'open' }`, else
  `isolation-floor / local-sandbox-mismatch` (fatal, added to `FATAL_RULES`).
- proxy adapter must be `LOCAL_OPEN_PROXY_ADAPTER` (`'open-local'`), else
  `proxy-refused / local-proxy-mismatch` (not fatal: wiring/restart fixes it).
- still enforced: `runner-below-ceiling`, and the limits-over-ceiling checks.

Start-up already refuses local mode for client work, an organisation, a key route, cloud sandbox
parts, non-local environment, and tracker/control/app repos outside the owner's account
(`service/src/local-mode.ts`), so the branch is only reachable inside decision 47's scope.

## Verified

Applied in a scratch copy of the tree: `gates/sandbox.test.ts` + the new `gates/sandbox-local.test.ts`
93/93 green; e2e `(cu)` 3 passed (the full request → triage → build → verify → merge on the seat
route in local mode, run row `poc-vm`/`open`) with the "until applied" case skipped by design.
In the real tree today `(cu)`'s run case is skipped (`it.skipIf(!LOCAL_GATE)`, detected via the
exported `sandboxStartGate`) and the "until applied" case asserts nothing runs. After applying,
nothing else changes: the scenario picks it up by itself.

## Apply

From the repo root: `patch -p1 < <this diff>` (diff 1), then create `gates/sandbox-local.test.ts`
(file 2). Then: `pnpm --filter @asf/service test -- src/gates` and
`pnpm --filter @asf/e2e test -- src/cu-local-mode.test.ts` (both routes).

### Diff 1: `core/packages/service/src/gates/sandbox.ts`

```diff
--- a/core/packages/service/src/gates/sandbox.ts	2026-12-01 09:44:30.967218340 +0000
+++ b/core/packages/service/src/gates/sandbox.ts	2026-12-01 22:34:39.358936496 +0000
@@ -13,11 +13,13 @@
 import {
   DEFAULT_EFFECTIVE_SANDBOX,
   type DeployConfig,
+  deployModeOf,
   type EffectiveConfig,
   type EffectiveSandbox,
   EGRESS_ORDER,
   ISOLATION_ORDER,
   isolationSatisfies,
+  LOCAL_OPEN_PROXY_ADAPTER,
   type StartCheck,
 } from '@asf/api';
 import type { RepoFacts } from '../context.js';
@@ -59,6 +61,10 @@
   // proxy-refused
   noProxyConfig: 'no-proxy-config',
   proxyNotWired: 'proxy-not-wired',
+  // Decision 80 (`deploy.mode: local`): the adapter is not exactly the Lima VM, or the proxy is not
+  // the open-local one (isolation-floor, proxy-refused).
+  localSandboxMismatch: 'local-sandbox-mismatch',
+  localProxyMismatch: 'local-proxy-mismatch',
 } as const;
 const G = SANDBOX_GATE_RULES;
 
@@ -134,6 +140,7 @@
 
 /** Every refusal of `sandboxStartGate`, in check order. */
 export function sandboxGateRefusals(i: SandboxStartGateInput): GateRefusal[] {
+  if (deployModeOf(i.deploy) === 'local') return localGateRefusals(i);
   const out: GateRefusal[] = [];
   const sb = laneSandbox(i.config.lane);
   const ceilings = i.config.policy.ceilings;
@@ -155,7 +162,21 @@
   else if (deliveredEgress === EGRESS_ORDER.indexOf('none') && sb.egress !== 'none')
     out.push(refusal(floor, G.egressUnavailable, 'the sandbox adapter cannot reach the run proxy'));
 
-  // ---- limits-over-ceiling (the spec narrows; this re-checks what was applied) ----
+  out.push(...limitsOverCeiling(sb, ceilings));
+
+  // ---- proxy-refused (runtime 1: no sandbox without its run's proxy) ----
+  const px = 'proxy-refused';
+  if (!i.deploy?.proxy) out.push(refusal(px, G.noProxyConfig, 'no run proxy is configured'));
+  if (!i.proxy || i.proxy.adapter === 'not-wired') out.push(refusal(px, G.proxyNotWired, 'no run proxy is wired'));
+  return out;
+}
+
+/** limits-over-ceiling (the spec narrows; this re-checks what was applied). In both modes. */
+function limitsOverCeiling(
+  sb: EffectiveSandbox,
+  ceilings: SandboxStartGateInput['config']['policy']['ceilings'],
+): GateRefusal[] {
+  const out: GateRefusal[] = [];
   const over = 'limits-over-ceiling';
   const laneEgress = rankOf(EGRESS_ORDER, sb.egress);
   if (laneEgress >= EGRESS_ORDER.length || !Array.isArray(sb.allowHosts))
@@ -169,11 +190,31 @@
     if (sb.allowHosts.some((h) => !allowed.has(hostKey(h))))
       out.push(refusal(over, G.allowHostsOverCeiling, 'a lane allowHosts entry is outside the ceiling'));
   }
+  return out;
+}
 
-  // ---- proxy-refused (runtime 1: no sandbox without its run's proxy) ----
-  const px = 'proxy-refused';
-  if (!i.deploy?.proxy) out.push(refusal(px, G.noProxyConfig, 'no run proxy is configured'));
-  if (!i.proxy || i.proxy.adapter === 'not-wired') out.push(refusal(px, G.proxyNotWired, 'no run proxy is wired'));
+/**
+ * Decision 80 (`deploy.mode: local`; decisions 66, 69): the owner's Mac, inside decision 47's scope
+ * (start-up refuses client work, an organisation, a key route and a repo outside the owner's account:
+ * `service/src/local-mode.ts`). The owner set aside the isolation floor and the run proxy there
+ * (decision 66), so neither `deploy.sandbox` nor `deploy.proxy` is read. What still holds: the adapter
+ * delivers exactly the Lima VM's `poc-vm` and `open` (recorded on the run row; anything else is fatal),
+ * the proxy is the open-local one, the Runner is within its isolation ceiling, and the lane within its
+ * egress ceilings. Cloud mode never reaches this branch.
+ */
+function localGateRefusals(i: SandboxStartGateInput): GateRefusal[] {
+  const out: GateRefusal[] = [];
+  const sb = laneSandbox(i.config.lane);
+  const ceilings = i.config.policy.ceilings;
+  const ceiling = ceilings.isolation ?? 'vm';
+  const floor = 'isolation-floor';
+  if (i.delivered.isolation !== 'poc-vm' || i.delivered.egress !== 'open')
+    out.push(refusal(floor, G.localSandboxMismatch, 'local mode runs on the Lima VM sandbox only'));
+  if (!(ISOLATION_ORDER as readonly string[]).includes(sb.isolation) || !isolationSatisfies(sb.isolation, ceiling))
+    out.push(refusal(floor, G.runnerBelowCeiling, 'the Runner isolation is weaker than the isolation ceiling'));
+  out.push(...limitsOverCeiling(sb, ceilings));
+  if (i.proxy?.adapter !== LOCAL_OPEN_PROXY_ADAPTER)
+    out.push(refusal('proxy-refused', G.localProxyMismatch, 'local mode runs behind the open-local proxy only'));
   return out;
 }
 
@@ -185,6 +226,7 @@
 ];
 /** Rules about what the running adapter delivers (see `fatal`). */
 const FATAL_RULES: ReadonlySet<string> = new Set([
+  G.localSandboxMismatch,
   G.deliveredBelowRunner,
   G.deliveredBelowCeiling,
   G.egressNotEnforced,
```

### File 2 (new): `core/packages/service/src/gates/sandbox-local.test.ts`

```ts
// Decision 80 (`deploy.mode: local`): the sandbox gate's local branch. It accepts exactly the Lima VM
// (`poc-vm`, open egress) behind the open-local proxy; the Runner and lane ceilings still hold; cloud
// mode is untouched (a `poc-vm` adapter, an open-local proxy or no deploy block still refuse there).
import {
  DEFAULT_EFFECTIVE_SANDBOX,
  type DeployConfig,
  type EffectiveConfig,
  type EffectiveSandbox,
  LOCAL_OPEN_PROXY_ADAPTER,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { SANDBOX_GATE_RULES as G, sandboxStartGate } from './sandbox.js';

type Ceilings = EffectiveConfig['policy']['ceilings'];
function config(sandbox: Partial<EffectiveSandbox> | null, ceilings: Partial<Ceilings> = {}) {
  return {
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 2,
      ...(sandbox ? { sandbox: { ...DEFAULT_EFFECTIVE_SANDBOX, ...sandbox } } : {}),
    },
    policy: {
      name: 'local',
      apps: {},
      areas: [],
      approveMerge: null,
      ceilings: { maxTurns: 50, timeoutMinutes: 30, maxOpenPRs: 2, models: [], ...ceilings },
      deny: [],
    },
  } as unknown as Pick<EffectiveConfig, 'lane' | 'policy'>;
}

const LOCAL: DeployConfig = { mode: 'local', clientWork: false, sandbox: null, proxy: null };
const LIMA = { isolation: 'poc-vm', egress: 'open' };
const OPEN = { adapter: LOCAL_OPEN_PROXY_ADAPTER };

describe('decision 80: the sandbox gate in local mode', () => {
  it('passes the Lima VM behind the open-local proxy, with no deploy.sandbox or deploy.proxy', () => {
    expect(sandboxStartGate({ config: config(null), delivered: LIMA, deploy: LOCAL, proxy: OPEN })).toEqual({
      ok: true,
      sandbox: DEFAULT_EFFECTIVE_SANDBOX,
    });
  });

  it('anything but exactly poc-vm and open is fatal (the run fails, as a delivery below the floor)', () => {
    for (const delivered of [
      { isolation: 'vm', egress: 'package-mirrors' },
      { isolation: 'poc-vm', egress: 'none' },
      { isolation: 'container', egress: 'open' },
      { isolation: 'unknown', egress: 'open' },
    ]) {
      const r = sandboxStartGate({ config: config(null), delivered, deploy: LOCAL, proxy: OPEN });
      expect(r).toMatchObject({ ok: false, check: 'isolation-floor', rules: [G.localSandboxMismatch], fatal: true });
    }
  });

  it('any other proxy is refused (the run stays queued: a restart fixes wiring)', () => {
    for (const proxy of [{ adapter: 'envoy' }, { adapter: 'not-wired' }, { adapter: 'node' }]) {
      const r = sandboxStartGate({ config: config(null), delivered: LIMA, deploy: LOCAL, proxy });
      expect(r).toMatchObject({ ok: false, check: 'proxy-refused', rules: [G.localProxyMismatch], fatal: false });
    }
  });

  it('the Runner and lane ceilings still hold', () => {
    const weak = sandboxStartGate({
      config: config({ isolation: 'container' }, { isolation: 'vm' }),
      delivered: LIMA,
      deploy: LOCAL,
      proxy: OPEN,
    });
    expect(weak).toMatchObject({ ok: false, check: 'isolation-floor', rules: [G.runnerBelowCeiling] });
    const wide = sandboxStartGate({
      config: config({ egress: 'open' }, { egress: 'package-mirrors' }),
      delivered: LIMA,
      deploy: LOCAL,
      proxy: OPEN,
    });
    expect(wide).toMatchObject({ ok: false, check: 'limits-over-ceiling', rules: [G.egressOverCeiling] });
    const host = sandboxStartGate({
      config: config({ egress: 'package-mirrors', allowHosts: ['x.example.com'] }, { egress: 'package-mirrors' }),
      delivered: LIMA,
      deploy: LOCAL,
      proxy: OPEN,
    });
    expect(host).toMatchObject({ ok: false, check: 'limits-over-ceiling', rules: [G.allowHostsOverCeiling] });
  });

  it('cloud mode is unchanged: the Lima VM, the open-local proxy or no deploy block still refuse', () => {
    for (const deploy of [null, undefined, { sandbox: null, proxy: null }, { ...LOCAL, mode: 'cloud' as const }]) {
      const r = sandboxStartGate({ config: config(null), delivered: LIMA, deploy, proxy: OPEN });
      expect(r).toMatchObject({ ok: false, check: 'isolation-floor', fatal: true });
      if (!r.ok) {
        const rules = r.refusals.map((x) => x.rule);
        expect(rules).toEqual(
          expect.arrayContaining([G.noSandboxAdapter, G.deliveredBelowRunner, G.egressNotEnforced]),
        );
        expect(rules).toContain(G.noProxyConfig);
        expect(rules).not.toContain(G.localSandboxMismatch);
      }
    }
  });
});
```

## §2 (smaller, for the owner of `core/scripts/poc-setup.sh`): keep the local block, say "local"

Not applied (outside my paths). Today setup rewrites `service.yaml` on every run without a `deploy`
block and warns "stay on the v0.5 release". The guides (docs/getting-started 01 step 6,
troubleshooting) tell the owner to add the block again after any setup run; this removes that step.
The awk filter was checked by hand on a sample file; the rest is untested.

```diff
--- a/core/scripts/poc-setup.sh
+++ b/core/scripts/poc-setup.sh
@@ step_service_config() {
-  local text out
+  local text out deploy
@@
   text="$(render_service_yaml)"
+  # Decision 80: keep the owner's hand-written deploy block (setup writes none).
+  if [ -f "$ASF_SERVICE_YAML" ]; then
+    deploy="$(awk '/^deploy:/{on=1; print; next} on && /^[^[:space:]#]/{on=0} on' "$ASF_SERVICE_YAML")"
+    [ -n "$deploy" ] && text="$text"$'\n'"$deploy"
+  fi
@@
-    if [ "$out" = "ok no-deploy" ]; then
+    if [ "$out" = "ok local" ]; then
+      asf_ok "local mode (decision 80): the Lima VM, open egress, the seat route, your own repos only"
+    elif [ "$out" = "ok no-deploy" ]; then
       asf_warn "no deploy block: this v0.6 service refuses to start without one (README §8.1)"
-      todo "stay on the v0.5 release until the real conformance run passes (README §8.8); then add the deploy block (README §8.2)"
+      todo "add the local block (docs/getting-started/01-install-local.md step 6), or the cloud deploy block (README §8.2)"
     fi
@@ case 'service-config': {
-      console.log(c.deploy?.sandbox && c.deploy?.proxy && c.deploy?.seatBox ? 'ok' : 'ok no-deploy');
+      // Decision 80: `mode: local` is its own valid deployment (its start checks run at service start).
+      console.log(
+        c.deploy?.mode === 'local' ? 'ok local' : c.deploy?.sandbox && c.deploy?.proxy && c.deploy?.seatBox ? 'ok' : 'ok no-deploy',
+      );
```

Also stale, not mine: `core/README.md` §1/§8 still say ring 0 stays on v0.5 and show the pack tag
`v0.5.0`; one line there pointing to `deploy.mode: local` would match the guides.
