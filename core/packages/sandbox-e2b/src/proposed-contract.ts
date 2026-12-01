// Contract additions this adapter needs before V6-0 lands (plan-v0.6 §5). Defined here so the
// package builds against today's seams; the exact diff is in core/.build/requests/ahead-v06-e2b.md.
// When V6-0 applies it, these definitions are deleted and imports move to `@asf/seams`.
import type { ProxySpec } from '@asf/seams';

/**
 * Plan §5: "SANDBOX_CREATE_RULES gains: isolationUnavailable, proxyRequired, templateMismatch".
 * Proposed as three new keys of `SANDBOX_CREATE_RULES` in `seams/src/rules.ts`; the existing
 * `hostReachable` ('host-reachable') is reused for the in-VM probe.
 */
export const E2B_CREATE_RULES = {
  /** `/dev/kvm` missing or unusable: no microVM, so no run (decision 18; inv-50). */
  isolationUnavailable: 'isolation-unavailable',
  /** `opts.proxy` absent or malformed: a sandbox never starts without its proxy (inv-47, inv-48). */
  proxyRequired: 'proxy-required',
  /** The template's build is not the one pinned in deployment config, or `opts.image` names another. */
  templateMismatch: 'template-mismatch',
} as const;

/**
 * Plan §5 / §3.1: `delivers()` for this adapter. Direct egress from the microVM is none; the
 * only way out is the proxy, whose plan (`package-mirrors` at most without the `open` gate)
 * sets the run's egress. Declared as `package-mirrors`, as `FakeSandbox` will after V6-0.
 */
export const E2B_DELIVERS = { isolation: 'vm', egress: 'package-mirrors' } as const;

/**
 * Proposed addition to `SandboxContractEnv` (`seams/src/contract/sandbox.ts`):
 *
 *   createOpts?: () => Promise<{ image?: string; size?: string; proxy?: ProxySpec }>;
 *
 * Every `create` in the suite passes these options. An adapter that refuses `create` without a
 * proxy (this one, inv-47) needs it; until then the test wraps the adapter (see
 * `withCreateOpts`), which is what the suite would do.
 */
export type ContractCreateOpts = () => Promise<{ image?: string; size?: string; proxy?: ProxySpec }>;
