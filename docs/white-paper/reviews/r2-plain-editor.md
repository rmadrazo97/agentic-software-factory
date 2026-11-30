# r2 — plain-language editor

**Verdict.** Keeps reading through section 3, then stalls: sections 4–6 use about a dozen undefined house terms and repeat four facts.

## Top 5 changes

1. **Define or replace house terms.** Add under the status block: "*Harness*: a vendor's agent program (Claude Code, Codex). *Forge*: the code host (GitHub). *Spike*: a short test we have not yet run." Replace: "one adapter per seam" → "one integration of each kind"; "Other forges and model routes are seams in the design, not v1 features" → "Other code hosts and model providers are planned, not in v1"; "fails closed" → "stops"; drop "(`maxOpenPRs`)", "(H1 to H5)" and "H3".

2. **State each limit once.** Cut from section 10 the PoC bullet and "The review split is open" (sections 4 and 6 say both). Cut the GDPR sentence ending section 5; section 9 keeps it.

3. **Shorten the PoC paragraph** (115 words) → "**One exception.** The owner's proof of concept runs unattended on the owner's own Claude Code subscription. Our sources read this as not allowed on consumer plans; the provider has not been asked. Agent commands can read the stored login, which breaks our own safety rule, and there is no dollar cap. The owner accepts this for their own account only. No client work runs this way [16]."

4. **Split the "Stolen credentials" cell** (63 words) → "The sandbox holds none. A proxy outside it holds the model key and test keys and adds each only for its registered address. Code-host tokens stay in the service. Runs never get production credentials [18]."

5. **Plain headings and abstract.** "Doors, not a harness" → "Keep your own tools"; "Governed lanes" → "One queue, one set of rules"; "thin, governed software factory" → "small managed service that runs coding agents under fixed rules".

## Wrong or unsupported claims

- **Response.** Operator-model adds "outside closures announced 14 days ahead", up to four weeks a year. The paper omits it.
- **Assessment "credited against month one".** Business states that credit explicitly only for the $2,000 scaffold session; confirm.
- **Cap sizes** "1–5, 5–30, 50–150" overlap at 5 and skip 31–49.
- **Section 6** starts work with "style and CI", but the section 2 table omits their rates (78%, 75%), and business line 104 lists only chores, docs, CI.

## Keep exactly as is

The value-verdict table and "Week 12 can only count against us."
