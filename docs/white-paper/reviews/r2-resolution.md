# r2 resolution: white paper v1 → v2

2026-11-30. Five reviews applied: investor, peer consultant, plain-language editor, finance lead, provider partner. Every disputed fact was checked against the designs and source records before the text changed. Round 1's fixes stand unless a row below says otherwise.

Body is 2,614 words without references (tokens containing a letter or digit; table pipes not counted). **The 2,400 target was missed by about 215 words.** v1 was reported as 2,596 (r1-resolution); round 2 asked for about fifteen additions, and the cuts below paid for them but no more. What would go next is listed at the end.

Sections are renumbered because v1's §7 was cut: v1 §8 → §7 (offers), §9 → §8 (who for), §10 → §9 (limits), §11 → §10 (references).

## Changed

| Topic | v2 | Checked against |
|---|---|---|
| Moat | §3 opens: a vendor can ship every feature; we sell the service and operating model, a person who answers for the result. §9 "Vendors move fast" no longer lists three features as the difference; it states the bet and that it could be wrong | business M1, M2; S-531 ("a service gap, not a software gap") |
| First buyer | §8 lists buyers in order: tech-native small teams first; one non-technical "rescue, then operate" client as a pilot | decision P10; business §5 |
| Competitor claims | "Only Anthropic and Cursor ship approval policies" removed. The table now gives S-532's own ratings: GitHub Copilot full; Cursor full (beta); Anthropic partial (public beta); Devin and Factory partial; Codex and Antigravity none. Retrieval date added. "One-off" cleanup cut | S-532 competitor table; S-536 |
| Demand evidence | §8: demand is unproven; agencies sell cleanup [S-536]; 33% of small-business owners spend nothing on AI [S-529] | business §2 |
| Full bill | "Fixed or variable" column; one worked month ($3,500 + at most $300 = at most $3,800, plus unpriced host and seats; the $2,000 assessment counts toward the fee) | business P3, §3; cost defaults |
| 80% and 100% of the cap | Stated in the "Runaway spend" row: at 80% only accepted work and alerts start; at 100% nothing starts until the cap is raised or the month ends; the cap bounds cost, so output varies | cost lines 51–52 |
| Provider tier cap | New "Provider limit" line: Anthropic caps a new organisation at $500 a month or less; onboarding sets our cap at or below the tier and requests an increase | S-465; model-access line 41 |
| Cap bands | "Up to 5", "6–30", "50–150", and "none set for 31–49" | cost line 84 (source says 1–5, 5–30, 50–150) |
| Price-change notice, pause, exit | One billing cycle's notice; none inside a pilot. A pause is planned; whether the fee stops is not set | business P5 and §4 rules |
| "Exit is free" | Replaced. "No better": the last month's fee is credited, and that is the whole remedy. Below the table: the client can leave in any month whatever the verdict; refund or credit note is not set | decision P8; value §5; business P5 |
| Exit checks | Defined in one line each in §3, with "contract term; each side pays its own time" and the solo exception | delivery lines 49–56; decision C4; values exception (Solo exit) |
| Response terms | Two working days, outside at most four closure weeks a year announced 14 days ahead; 5% credit per late day, capped at 25% | decision C3; operator-model line 77 |
| Extras | "Quoted separately, before work starts", with the upgrade pilot and the $2,000 scaffold session added. "Legal work is not ours to give". Liability cap moved here from the limits | decision P2, P3; vision lines 72–76; C6 |
| "Fixed operating work" vs "runs the factory" | The fee bullet no longer says "runs"; it says "keeps the factory updated and answers for it". The extras line says the designs name "per-client operating work" without listing it, and that a proposal must list it before a client signs | decision P2; operator-model line 151. No design defines the item |
| House terms | "Harness" and "spike" defined once in the status block. "Forge" → "code host"; "seam" → "integration" / "planned, not in v1"; "doors" → "CLI, MCP and chat"; "fails closed" → "stops"; `maxOpenPRs`, "H1 to H5" and "H3" dropped from the text. Headings made plain | — |
| Each limit once | Removed from the limits section: the PoC bullet, the review-split bullet, the "Unproven" list (the *(spike)* marks carry it). GDPR sentence removed from §5 (kept in the status block and §8) | — |
| PoC paragraph | Shorter. "Our reading of Anthropic's terms", not "our sources read": own-repo `claude -p` is documented as allowed; an unattended factory is not allowed on Pro or Max and unclear on Team or Enterprise. Not asked; a no ends it; the stake is the owner's account | S-479 table line 71; S-478 row (c); model-access lines 119–121; decision 47 |
| Own-plan wording | "Under its limits, outside the factory's count and cap" replaces "uncounted and uncapped" | S-480; cost line 62 |
| No-training claim | Scoped: on the Anthropic API while the Development Partner Program stays off; on OpenRouter, account settings the client must set, with upstream terms | S-464 §E; S-356; model-access line 29 |
| Account responsibility | One sentence: the client's provider account answers for what agents do; a usage-policy breach can suspend it | S-464 D.5, I.3 |
| "Passing through" vs "no markup" | The limits now say: we do not resell or re-bill; the client contracts with and pays the provider; counsel has yet to confirm this is not resale. Model spend is "never on our invoice" | business P4; model-access line 39; K4a |
| Seat prices | "$10–200 a seat [business §2]" replaced by "$8–500 a month, plus usage", cited to the S-532 record, which holds the plan prices | S-532 |
| H1 and H3 | Thresholds and dates named in §9 | business §4 |
| Solo ceiling | Two Evolve slots at 25% off are $5,250 a month; when to hire is undecided | decisions P12, P15, T1 |
| v1 §7 and the values clause | §7 (context, shadowing) and "designed against nine written values" cut. The context rule stays in the "Poisoned memory" row | — |
| Smaller fixes | "At one model vendor" → "At Anthropic" (F-003, S-065). Status block: no vendor has reviewed the paper. Rescue lists `AGENTS.md`. Operate says fixes go through the client's reviewers. Evolve row loses "unlimited queue". Life of a change is a paragraph; the evidence table is three bullets with the same caveats | vision line 56; business T2 |

## Declined

| Request | Why |
|---|---|
| Keep "What the fee buys" word for word (peer consultant) | The finance lead showed "runs … the factory" overlaps the separately priced operating work. One word group changed; the rest is kept |
| Keep the value-verdict table word for word (plain editor) | The owner asked for "exit is free" to be replaced. Only that cell changed |
| Cut the vendor table to its closing paragraph (peer consultant) | Round 1 added it and the task asks for claims exactly per S-532. Kept, smaller: five rows, S-532's ratings |
| Retention figure "30 days", zero retention "needs Enterprise" (provider) | S-356 was read through a summarising fetcher. The paper keeps only "we promise no zero retention" |
| Send the question to Anthropic before publishing (provider) | The owner's choice (decision 47, K4a). The paper says it has not been asked |
| Drop "style" from the starting classes (plain editor) | Decision T1 lists chores, docs, style and CI. The 78% and 75% rates were not added, for length |
| Say whether Rescue's $5,000 is credited; exit notice period (peer consultant, finance) | No design says. Not stated as open either, for length; the offer table gives the price only |
| Fix the cap bands in `docs/cost/README.md` (finance) | Out of scope: only the white paper may be edited. **Pointer for the cost owner:** bands overlap at 5 and skip 31–49 |
| Define "fixed operating work" (finance) | No design defines it. **Pointer for the owner:** list it before the first proposal |

## Dropped for length

The diagram caption (its one claim moved into the text); the shadowing sentence and its reference; the dedicated-OS-user alternative in the PoC paragraph (the VM stays); test-key owner and rotation date; "the client's own CI deploys"; "one onboarding at a time"; the "Value may be unmeasurable" bullet (its one new fact moved to §6).

## To reach 2,400

About 215 more words would have to go. Candidates, in order of least harm: the Heartbeat paragraph (28); the Gates paragraph (55); the Builder.ai precedent (20); the class-rate evidence bullet (17); the Anthropic "80% waiting" sentence (16); the second data-handling paragraph (60, a round 1 security fix). Not cut without the owner's say.
