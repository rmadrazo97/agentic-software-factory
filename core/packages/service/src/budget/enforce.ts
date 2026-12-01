// Decision 59 (Round 11, 2026-12-01): budgets are record-only in this first version. Clients bring
// their own model keys and pay the provider directly; the factory records calls, tokens and dollars
// (dollars only where a price row is given) per run and per UTC month, for traceability. The run
// caps (`maxBudgetUsd`, count mode's call cap), the 80% and 100% month rules and the provider-limit
// preflight warn and report (`budget.warning`, the notices, `status`, the digest, Slack); they never
// stop, hold or refuse work. The provider's own spend limit is the hard stop: its refusals (a
// `budget`, `auth` or `queue` answer) still stop the step and requeue the run.
//
// The enforcing code path stays, behind this one constant, so the owner can turn it back on by a
// human-merged pull request. Nothing else turns it on: wiring never passes `BudgetOptions.enforce`
// (tests of the kept path do).
//
// What enforcement never covered and stays on whatever this says (security, not budget): the key
// only at the proxy, the exact host, method and path, the server-tool / remote-MCP / priced-beta
// guard, subscription tokens refused as keys, the key file checks, the lease, drift ending the step,
// the answer classes and their requeue, and the harness digest.

/** False: record and warn only (decision 59). True: v0.7's caps, month rules and preflight refuse and hold. */
export const BUDGET_ENFORCE: boolean = false;

/**
 * The preflight rules that are not budget rules: they stay refusals whatever `BUDGET_ENFORCE` says
 * (a model map that names no route can start nothing).
 */
export const PREFLIGHT_ALWAYS_REFUSES: readonly string[] = ['route-unknown'];
