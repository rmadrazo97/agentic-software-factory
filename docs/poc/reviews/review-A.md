# Review A — design fidelity

**Verdict: ready with fixes.** The loop, gates and `.factory/` examples match the designs, and the cited decision numbers are right. Six majors need fixing before wave 0 freezes seams and schemas.

## Major

1. **The attended lane is deferred for a reason the plan has already removed.**
   - Evidence: plan §17 D10 says `factory start` "needs the MCP door with OAuth". D7 replaces OAuth with a scoped token for the same `get_brief` tool. Decision 54 puts the lane in "this first version and the PoC". Architecture `execution.md` lists `factory start` as what "works today" within the terms; v0.1 ships only the route that is a terms exception. The owner calls it a key problem.
   - Fix: add a launcher package to v0.1: `factory start <key> --agent claude` with an item-scoped `get_brief` token, the kit text, the clear list, `--strict-mcp-config`, the takeover check and the live-run refusal. The subset accepts one `session` lane; `needs-you` shows the owner's own pull requests. The service rules (lane cap at review, session review briefs, run from the session head) stay in v0.2.

2. **Proposed decision 55 under-declares the exception.**
   - Evidence: it names runtime invariant 4 only. `local-user` has no proxy, so runtime invariants 1, 2 and 9 and security invariant 4 (`egress: open` with a private repo) also fail. Decision 47's row covers only the model host. Roadmap v0.1 claims "security invariants 1 to 5", but 1 (home persists) and 4 do not hold.
   - Fix: name those invariants in decision 55. Store `egress_delivered: open` on the run row. Refuse an explicit `sandbox.egress` in the subset. Roadmap: "security 2, 3, 5; 1 and 4 at v0.4".

3. **Wave-0 seams are shaped for the PoC adapters, so v0.4 and v0.5 must change them.**
   - Evidence: plan §3. `ModelRoute` is typed `name: 'seat'; countsSpend: false; proxy?: never`. `Sandbox.create(runId, stepId)` lacks the image, size, and proxy address and CA that runtime's "Sandbox interface" requires. `isolation()` carries `poc-*` values. `setStatus` hard-codes `'factory/verify'`. `kill` is a verb beyond runtime's five. The roadmap promises no rewrite.
   - Fix: write the full-design signatures now (`name: string`, `proxy?: ProxySpec`, `create(runId, stepId, opts)`, a status-name parameter). Fold `kill` into `destroy`.

4. **The subset table does not classify every spec field.**
   - Evidence: plan §5 says the layer "never ignores a safety field". Unclassified: `sandbox.isolation` and `egress` values; `ceilings.{tools, egress, allowHosts, maxBudgetUsd, isolation, maxRaisedPerDay, maxOpenRaised}`; `areas[].ship/build` (team lists: a second level-holder, as `levels` is); `packs.allow`; `apps.*.environment`; pack policies such as `core:baseline`; Agent files.
   - Fix: WP-2 owns a table with one row per schema leaf: enforced, refused, or inert with the reason. A test fails on any unclassified leaf.

5. **Triage is not specified, and the general step breaks decision 23.**
   - Evidence: plan §3 step 4 gives every step `--allowedTools` and `get_brief`. Decision 23 and signals 2 say triage has no tools and alone reads raw text. `run_steps.kind = triage` needs a `run_id`, but no run exists before accept (§8) and `runs.brief_id` points to an accepted brief.
   - Fix: add a triage section: no checkout, no tools, no MCP server, masked text on stdin, output parsed against the brief schema, a nullable `run_id`.

6. **Roadmap v0.3 turns on auto-merge against security's Solo default.**
   - Evidence: security, "Defaults per size": auto-merge is off at Solo. The roadmap lets v0.3 come before v0.4, so auto-merge could run on `seat` with open egress.
   - Fix: v0.3 computes "would auto-merge" in report-only mode. Real auto-merge comes after v0.5.

## Minor

7. **Hidden-text scan scope.** Plan §9 inv 9 scans "added lines". Security limits it to instruction and skill files.
8. **Item states.** §8 also drops `Triaged`. Runtime 8's approval expiry (14 days) is absent: add `expires_at` now.
9. **Model map.** Use cost's key names (provider and plan), not `route`. Enforce agents invariant 2: a tier's model ID is write-once.
10. **Roadmap claims.**
    - Decisions 18, 27 and 44 are "closed" in two rungs. Decision 53 is in none.
    - v0.2 claims decision 48 but omits "a run starts from the requester's `session` head" and attended invariant 2. Add both to its exit check.
    - "Items in the service table" and "doors differ" have no proposed decision-log row (values, rule 3).
