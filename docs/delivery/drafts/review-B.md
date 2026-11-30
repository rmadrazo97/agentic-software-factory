# Review B (thinness): Client Delivery v0

**Verdict:** closes both scope items, but carries one skill, one script and four numbers too many. Values test 1 fails as written (issue 1).

## Issues

1. **Blocker: the surface count is wrong, and the heartbeat is not eight numbers.** Number 2 is two values (median, p75) and number 5 is two (ratio, wait): ten. Closed [code-health](../../code-health/README.md) §5 and §7 already place **two lines in the heartbeat** (ratchet trips, debt left); the draft never mentions them. Total: twelve, against a scope item of "7–8". **Fix:** six of ours plus code-health's two, as in issue 2.

2. **Major: four numbers can go.**
   - **Change size (4):** already bounded by `maxLines` (code-health §2: "Change size is already `maxLines`"). A gated number barely moves. Keep it in the onboarding "before" only.
   - **Spend on unmerged work (8):** define number 7 as *all* run cost of the week ÷ merged changes. Waste then raises 7, and acceptance (6) shows the same thing as a count.
   - **Open ÷ `maxOpenPRs` (5a):** the lane budget caps it, so "above 1.0" may never fire. Keep the median review wait.
   - **p75 lead time (2b):** show the median; p75 belongs in the detail link.
   
   Result: released, lead time, fail rate, review wait, acceptance, cost per merged change, plus code-health's two. Eight. "Speed with stability" still holds (1 and 2 beside 3). The miss rule becomes: fail rate or review wait above baseline for two weeks.

3. **Major: `core:handover` is not needed.** Its three jobs:
   - *Draft the exit work items:* four fixed items. That is a checklist, not judgement.
   - *Write teach-back questions from `context/`:* `ask` with `core:answer` already returns checked quotes from context at every door.
   - *Fill `HANDOVER.md`:* the template already lives in closed [new-product](../../new-product/README.md). Moving it reopens that design for no gain.
   
   It runs once per engagement, the judgement sits with people, and no client has named it. **Fix:** add three headings (code, engineering, process) and the four-row exit checklist to the existing `HANDOVER.md` template. One sentence in this design says `core:onboard` proposes the same file for an existing codebase. New surface: zero skills.

4. **Major: the bus-factor script duplicates two things.** Onboarding §2 already computes ownership with fixed tools and the same privacy rules. And the pass condition (two client people with merge rights who have led a change) is already proven by exit check 1 plus `CODEOWNERS` for `.factory/**`. The draft itself calls the measure unproven on agent-written repos [S-426]. **Fix:** the check becomes "two names in `CODEOWNERS` for `.factory/**`, each of whom led one client-led change". Cut the script, the quarterly CI job and spike 2. Exit checks: three plus one static line.

5. **Minor: restated, should be pointers.** "What the client keeps" (keep only the Line A run-log dump and the baseline in git; link the rest); "The drill continues" (operator model 6); "Updates stay pull requests" (security, agents); the miss line (code-health §3 already has "a trend worsens → a digest line": share one).

6. **Minor: cut.** "Client's on-call sees 3 and 5" is a routing option nobody named. The "no use" digest line: number 1 reading zero already says it.

## Invariants
New: none. Restated (link them): decision 26, telemetry opaque IDs, always-human `.factory/**`, the drill.

## Smallest design
One digest block: eight lines (six computed here, two from code-health) and a footer, from one fixed script. One shared miss line. Three exit checks as tracker items plus a `CODEOWNERS` line, recorded in the existing `HANDOVER.md` template. No skill, no bus-factor script, no CI job. Spikes: 1 and 3 only.

## Spec delta
None.
