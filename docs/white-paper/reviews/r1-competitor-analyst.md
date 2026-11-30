# r1 · competitor-analyst

**Verdict.** I would keep reading, because the limits are stated. I would not yet accept the differentiation: the paper names no competitor, so "service gap" is asserted, not shown.

## Top 5 changes

1. **§2 Ownership: "Vendors now ship approval policies and review agents, each for its own stack. Nobody writes the policy…"** → replace with the table already in `docs/business/README.md` §2, cut to three columns (vendor, what it ships, gap left), with Devin and Factory rows from S-532.
2. **§10 "We bet the cross-vendor, client-owned operation stays a gap."** → "v1 is GitHub and Anthropic only, the same limits we list for Claude Approvals. Cross-vendor is a seam in the design, not a v1 feature. What differs in v1: fixed checks pick the tier (Cursor's and Anthropic's approvals can be a model's judgement), the queue is capped to the client's reviewers, and the run log sits in the client's cloud."
3. **§2 "The gap is a service gap, not a software gap."** → add the service competitors or cut the line. Proposed: "Agencies already sell cleanup of AI-built apps (Redwerk, Slopfix) [S-536]. We differ by leaving a running, client-owned factory behind, not a one-off refactor."
4. **§8 "The fair comparison is a contractor or a hire, not AI tool spend."** → add one line a buyer will ask for anyway: "The tools alone cost $20–200 a seat a month plus usage [S-532]; our fee buys the operation, not the tool."
5. **§3 "Doors, not a harness" paragraph** → cut "We build no model, no agent and no editor." §4 already says it.

## Wrong or unsupported claims

- **"each for its own stack"**: only Anthropic and Cursor ship approval policies. Codex publishes none and Google describes none (S-532). Say "two vendors".
- **"Nobody writes the policy for the client… or answers for the result [6]"**: sourced only from vendor docs. Agencies, Factory's enterprise engagements and 8090 were not checked for this; 8090 sells engagements. Narrow to "no vendor read".
- **"cross-vendor" (§10)** conflicts with §4 ("one adapter per seam: GitHub, the Anthropic API") and §9 ("Teams not on GitHub… wait").
- **Readiness levels 1–4 (§6)**: Factory ships "Agent Readiness" (S-532). Not unique.
- **Builder.ai [S-535]**, the closest failed precedent, is absent; one line in §10.

## Keep exactly as is

§10: "Vendors move fast… That bet could be wrong." (plus change 2).
