# ahead-v06-e2b requests (V6-3 built ahead; apply at v0.6 wave A)

Package `packages/sandbox-e2b` is built against today's seams. Its local stand-ins are in `src/proposed-contract.ts`; after these land, delete that file's definitions and import from `@asf/seams`.

## 1. seams: three create rules (owner: V6-0; plan-v0.6 §5 already lists them)
```diff
--- a/core/packages/seams/src/rules.ts
+++ b/core/packages/seams/src/rules.ts
 export const SANDBOX_CREATE_RULES = {
   leftoverProcess: 'leftover-process',
   hostReachable: 'host-reachable',
   hostMount: 'host-mount',
   /** A cron table, at job or linger flag exists for the run user (plan §3 "No cron, at or linger"). */
   scheduledJob: 'scheduled-job',
+  /** No usable `/dev/kvm`: no microVM, so no run (decision 18). */
+  isolationUnavailable: 'isolation-unavailable',
+  /** `opts.proxy` absent or malformed: no sandbox without its run proxy (runtime 1). */
+  proxyRequired: 'proxy-required',
+  /** The template build is not the pinned one, or `opts.image` names another. */
+  templateMismatch: 'template-mismatch',
 } as const;
```
Then in `sandbox-e2b`: `E2B_CREATE_RULES.x` → `SANDBOX_CREATE_RULES.x` (values are identical).

## 2. seams: `sandboxContract` passes create options (owner: V6-0)
Why: `E2bSandbox.create` refuses without a proxy (inv-47, plan §3.2 `proxy-required`), and the suite calls `create(run, step, {})`. The test wraps the adapter meanwhile (`src/testing/harness.ts` `withCreateOpts`); the suite should do it.
```diff
--- a/core/packages/seams/src/contract/sandbox.ts
+++ b/core/packages/seams/src/contract/sandbox.ts
 export interface SandboxContractEnv {
   sandbox: Sandbox;
+  /** Options for every `create` the suite makes (an adapter that needs a proxy gets one here). */
+  createOpts?: () => Promise<{ image?: string; size?: string; proxy?: ProxySpec }>;
@@
-    async function fresh(files: Record<string, string> = { 'a.txt': 'one\n' }): Promise<SandboxHandle> {
-      const h = await sb.create(run(), step(), {});
+    const opts = async () => (await env.createOpts?.()) ?? {};
+    async function fresh(files: Record<string, string> = { 'a.txt': 'one\n' }): Promise<SandboxHandle> {
+      const h = await sb.create(run(), step(), await opts());
```
…and the same `await opts()` in the three other `sb.create(…, {})` calls ("destroy is idempotent", "list works", "putFiles keeps a symlink"). `egressContract` (new in V6-0) should take the same option. Then `src/contract.test.ts` passes `createOpts: async () => ({ proxy: rig.proxy })` and drops the wrapper.

## 3. Root build and lint pick the package up (owner: V6-0 / workspace)
```diff
--- a/core/tsconfig.json
+++ b/core/tsconfig.json
     {
       "path": "./packages/sandbox-poc"
     },
+    {
+      "path": "./packages/sandbox-e2b"
+    },
```
```diff
--- a/core/scripts/lint-sh.sh
+++ b/core/scripts/lint-sh.sh
-  find scripts vm -type f \( -name '*.sh' -o -name 'asf-runner' \) -print0 2>/dev/null
+  find scripts vm packages/sandbox-e2b/template -type f \( -name '*.sh' -o -name 'asf-runner' -o -name 'asf-lockdown' \) -print0 2>/dev/null
```
(`src/template.test.ts` also runs shellcheck on both scripts when it is installed.) `core/OWNERS`: add `packages/sandbox-e2b/**  V6-3  full`.

## 4. Already applied in this branch: dependency-cruiser names the adapter
`.dependency-cruiser.cjs`: `ADAPTERS = '(sandbox-poc|sandbox-e2b|harness-claude|forge-github)'`, so `adapters-import-only-seams` and `only-wiring-imports-adapters` cover it (checked with a planted `packages/spec` import). The plan says `sandbox-e2b` may import `api` too; it needs only `seams`, so the rule is unchanged.

## 5. For V6-0's `DeployConfig.sandbox` (no change requested, a mapping)
`E2bSandboxOptions` ← `DeployConfig.sandbox`: `templateDigest` → `templateDigest`; the template ID needs a field too (`templateId`, proposed: add it beside `templateDigest`, or make the digest `"<templateId>@<buildId>"`). `e2bUrl` → `HttpE2bClient({ apiUrl })`. `DeployConfig.proxy.seatPort` should be appended to `hostProbePorts` by wiring (the probe then checks the seat listener is unreachable from the VM, inv-48). `maxConcurrent` is not enforced by the adapter (service/run's job).
