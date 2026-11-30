# r1 resolution: white paper v0 → v1

2026-11-30. Five reviews applied: solo founder, SMB CTO, skeptical engineer, security officer, competitor analyst. Every disputed fact was checked against the designs before the text changed. Body is 2,596 words without references (tokens containing a letter or digit; table pipes not counted).

## Changed

| Topic | v1 | Checked against |
|---|---|---|
| Who reviews | New paragraph in §6: the client's code owners approve and merge per tier; a slot is one pull request waiting on them. Our operator writes `.factory/` proposals and has no merge right alone. Our capacity is "changes we review per operator per week". Which client changes we review first is not in the designs; stated as open (§6, §10, H3) | operator-model (Access, Roles and capacity); business P1, H3 |
| "The client would lose nothing" | Removed. Now: the client keeps and may run everything; it loses factory updates and upkeep. §10 says factory updates stop, client runs and deploys continue | operator-model summary; delivery (After we leave) |
| Safety table | "Design targets, none tested" above the table; *(spike)* on credentials, sandbox, egress, usage reading and the operator grant. 30 minutes is "by default"; writes need an approver. microVM is the default "if the runtime passes its spike"; no KVM fails closed unless a merged Policy allows gVisor | operator-model line 52; runtime (Sizes, spikes); cost (count mode) |
| Model key | "Short-lived keys" removed. The proxy holds a long-lived model key (client-owned, spend limit at the provider) and long-lived test keys; forge tokens stay in the service | identity (How a run gets credentials, Testing credentials); model-access |
| PoC | The login is readable by agent commands and not contained; a dedicated VM or OS user bounds the loss; no dollar cap. "A written no" dropped: the provider has not been asked | model-access (Containment, lines 105–123) |
| Data handling | New paragraph in §5: provider and terms, no zero retention, 30-day text plus dumps, traces, personal data, processor role, 72 hours, no GDPR clients yet. GDPR also in the status block and first in "Not for" | compliance (sheet, retention, incidents) |
| Full bill | New table in §8: fee, model spend with default first-month caps, host (cost unmeasured, spike), seats. Items outside the fee listed as not yet priced | cost (defaults per size); runtime line 107; business §3 |
| Heartbeat | A solo client sees six numbers | delivery line 38 |
| Response | Factory faults only; no resolution time | operator-model line 77 |
| Competitors | Vendor table (seven rows) in §2; "only Anthropic and Cursor ship approval policies"; claim narrowed to "the vendor documents we read"; agencies and Builder.ai named | business §2; S-532, S-535, S-536 |
| "Cross-vendor" | Removed. §4 and §10 say v1 is GitHub plus one model route; other routes are seams | runtime; model-access |
| §2 caveats | Caveat column added (100+ stars, about 30% broken tasks, Python only); "read from summaries" | business §2 |
| Smaller fixes | Licence "will add, counsel to draft"; "a skill drafts, a person accepts"; week 12 can only count against us; "cannot tell" term stated exactly; Operate tiered by readiness; "we" is one person; slogan and unreferenced founder line cut; levels table, three-ways table, §7 and code-health text shrunk | compliance; value §5; business P2 |

## Declined

| Request | Why |
|---|---|
| "Our operator reviews every factory pull request first" (engineer, founder) | The designs do not say this. Writing it would be a new promise. Stated as open instead |
| Cut the PoC paragraph (founder) | The engineer asked to keep it and the owner asked for it stated honestly. Kept, shorter, with the security officer's corrections, so not word for word |
| "56% is not in F-003" (CTO) | It is (F-003, line 28). The source record is now cited beside it |
| "Not for any company that handles EU personal data" (CTO) | The owner's rule is "no client already under GDPR". Kept that wording; who falls under GDPR is counsel's question |
| Contractor comparison line (business P7) | Cut from the paper as the CTO asked; it stays a rule for proposals. No "fee buys our review" wording, for the reason in row one |
| Say what one slot yields per week (founder) | Unknown until the pilots. The paper says so |
| Readiness is not unique (analyst) | No uniqueness was claimed; Factory's "Agent Readiness" is now in the vendor table |
| Shadowing redaction detail (security) | The sentence was cut with the rest of §7; the paper now says only that shadowing is off until its terms are filled in |

## Dropped for length

Two rows of the §2 evidence table (merge rate by stars; 3 of 20 tasks), the control-half paragraph, the "later offers" line and the name bullet (the status line still says the name is undecided).
