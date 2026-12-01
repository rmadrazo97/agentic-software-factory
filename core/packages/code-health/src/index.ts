// @asf/code-health: the v0.5 gates' code-health pieces (plan-v0.5 3.4, 3.6; code health §1, §2).
// - `ratchet/`: the comparison step the `code-health` CI job runs (inv-44).
// - `autoMergeReport`: "would auto-merge", report only (inv-42, inv-46's built-in coverage rule).
export * from './automerge.js';
export * from './proposed-contract.js';
export * from './ratchet/index.js';
