# Compliance and Legal

> Final design, 2026-11-30, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Research: Q18 and Q7 (S-356 to S-362, S-364, S-436 to S-449). Closes "Compliance: SOC 2, DPAs, EU AI Act" and "Legal and IP". Fits [security](../security/README.md) (Compliance), [identity](../identity/README.md), [telemetry](../telemetry/README.md), [runtime](../runtime/README.md), [operator-model](../operator-model/README.md), the [factory-as-code spec](../factory-as-code/README.md) and [decisions](../decisions/README.md) 20, 27, 28.

> **Not legal advice.** This is a design for a consulting kit. Nothing below is a legal conclusion: where it describes law or contract terms it reports what a source record says, and counsel confirms it. Source records are summarised reads, not checked against the original texts. No document is used before counsel has read it, and no insurance statement before the broker has written it.

## Summary
Buyers ask a vendor whose agents read their code the same things: does it train a model, who else sees the code, who reviewed the output, who owns it, what happens if it copies someone. We answer with **facts the factory already records** and **standard documents we fill in**. Each client gets one hand-filled "AI use and compliance" sheet at signature. Behind it sit two standard cover pages (data processing, services), one licence check in the client's CI and one broker letter. We promise a process (checked, reviewed as the sheet says, disclosed, fixed on notice), never "this code cannot infringe". SOC 2 starts only when a named buyer asks in writing.

**New surface:** nothing in the service or the spec. The kit holds **one sheet, two cover pages, one CI template, one broker letter**.

## Service vs kit
**The service** adds nothing. It already records the pinned provider and plan per run (security invariant 6), the requester and agent stamps (identity), and the retained rows (decisions 27, 28).

**The kit** (documents and one CI file; people fill and merge them):

| Item | Named use | Built from |
|---|---|---|
| The sheet | Buyer questions; AI schedule of the contract; sub-processor list; incident contacts | Hand-filled template |
| DPA cover page | A client whose data we process | Common Paper DPA v1.1, terms unedited (CC BY 4.0) [S-439] |
| Services cover page | Every engagement | Common Paper PSA (CC BY) [S-444]. Its Additional Terms (below) are **custom drafting by counsel**, not fill-in |
| CI template | A client with no licence check of its own | ScanCode with a licence policy file [S-447] |
| Broker letter | Before the first paid install, and at renewal | Broker [S-362] |

Cut: trust page (the published blank sheet is the DPA's "security policy URL"), sheet generator, self-hosted snippet engine, SBOM on every delivery, VSA questionnaire, Bonterms as a second option. A buyer questionnaire is answered from the sheet when one arrives.

## The sheet
One page, in the client's control repo under `.factory/` (always-human) *(spike: validation ignores a non-manifest file; else `.github/`)*. Handed over at signature, not on request [S-449]. A person fills it; a Policy change that alters a line (a merge tier, egress, the provider) edits the sheet in the same human-merged pull request.

| Block | Content |
|---|---|
| Providers and terms | Provider, plan, who holds the contract, **terms version and date read**. Commercial terms only for lanes, never a consumer seat; a person's own seat is listed with its plan ([model-access](../model-access/README.md)); sources say these terms bar training on client content [S-356, S-357, S-358]. Enforced by contract only |
| Sub-processors | Two lists, each row name, country, task [S-439]. **Ours:** what we contract (the Line A host only under operator-model's our-account exception; the provider if we hold that contract). **The client's own vendors:** the cloud account that holds a Line A host (the default), forge, Langfuse organisation (region, US parent [S-364]), provider if theirs |
| Review | Which merge tiers are on. See "Reviewed" below |
| Run boundaries | Filled from the deployment's Policy: egress setting, credentials outside the sandbox (identity). Runner feedback and non-essential uploads are disabled in runner config [S-356] |
| Browser scripts | Only for apps that load third-party scripts: CSP state (enforcing, report-only or **none**), whether the script monitor is installed, its interval, and who answers its page and checks that it still runs. For pages that take cards: "supports the script inventory of PCI DSS 6.4.3; does not by itself meet 6.4.3 or 11.6.1" [S-514] ([security](../security/README.md), Proactive defence) |
| Retention and personal data | The table below |
| Shadowing | **Off until this block is filled.** Inputs allowed (session, documents, screenshots, video, recorder exports); each recorder, where it masks (before capture, on the device, or **server-side or not at all: flagged**), who can view its console and its retention; raw takes stay on the person's machine and are deleted at merge or withdrawal; pasted step text is brief text (decision 27); the purpose limit (work, never a worker: no scoring, timing or emotion inference), also a contract term; DPO and works-council dates where they apply; who owns a contractor's skill ([shadowing](../shadowing/README.md)) |
| Incident contacts | The client's security contact, our mailbox |
| EU AI Act | Role: **counsel to confirm per client**, and before Line B or the first EU client. Working position (owner, 2026-11-30): we configure others' models and agents and are not a provider of an AI system; no high-risk uses. S-360 reads coding agents as outside the high-risk list by default. AI-literacy: date of the onboarding walkthrough |
| Residual | Agents write most of the code. A small share of generated functions can closely match public code [S-448]; no scanner finds all of it |

### "Reviewed"
The sheet never says "every change is reviewed by a person". It says: every change passes the fixed checks; a person approves changes on the tiers listed; **on auto-merge tiers no person reviews before merge**. No agent approves or merges (value 6). The approver is the forge's pull-request review record, not the merger field, which may show the App. The requester stamp is in the retained run rows (decision 27).

### Retention and personal data
No number is fixed text. Each is a pointer, filled at signature.

| Where | What | Kept | Who deletes |
|---|---|---|---|
| Client's git and tracker | Code, author names and emails, issue text | The client's choice; git history cannot forget | Client |
| Run log | Brief text (masked, decision 20) | Decision 27 (text) | Service, by expiry |
| Run log | Text-free rows | Decision 27 (rows); dropping the ID-to-person row ends the link | Service; us on request |
| Nightly dumps (runtime) | A copy of the run log, text included | The lifecycle rule on the client's storage; kit default 30 days, so text can outlive decision 27 by that long | Client's storage |
| Traces | No text (telemetry) | Decision 28: on Langfuse Hobby (the Solo default), Core and self-hosted they **stay until the client deletes them** | Client |
| Provider | Prompts and outputs | The pinned plan's terms, read at signature. Zero retention is never promised by default [S-356] | Provider |
| Sandbox | Working copy | Destroyed at run end (runtime) | Service |

**Personal data.** We do process some: client staff (names, emails, forge handles, requester stamps) and customers who appear in issue text. Sources suggest this makes us a processor [S-438]; counsel confirms. Until then we act as a processor and sign the Common Paper DPA, and take no client already under GDPR (owner, 2026-11-30). A **data-subject request** goes to the client; within our DPA duty to assist [S-439 §6] we work down the table and report what cannot be erased (git history).

## Incidents and the 72-hour notice
Common Paper binds us to notify within 72 hours of awareness; one provider gives us 48 [S-439, S-356]. [Operator-model](../operator-model/README.md) covers factory faults and business hours, not data incidents, so the path is here:

1. Provider, host and forge security notices, breach notices included, go to **one mailbox that forwards, unread, to each client's security contact**. The client hears even when the owner is ill or under a change lock.
2. There is no outside backstop (owner, 2026-11-30: solo). The notice template is one paragraph in the sheet, which the client holds.
3. Where the client holds the provider contract, the notice reaches the client directly.
4. Our assessment follows the forward. Whether the forward counts as notice: counsel.

## Provider terms change
The sheet is a snapshot with a terms version and date. The owner re-reads provider terms quarterly and on every notice in the mailbox. On a change we tell the client. The client's remedies are **pause** (runs queue; no fallback to other terms, security invariant 6) or **swap** (a configuration edit, value 3, plus the DPA's sub-processor notice). Our notice window (10 business days plus 30 to object) is longer than one provider's 15 days [S-439, S-356]; the sheet states the gap; if the client objects, we pause that provider, then switch (owner, 2026-11-30).

## Contracts
- **DPA.** Common Paper, cover page only. Client paper is signed only inside a floor (72-hour notice, capped liability) and after counsel.
- **Services.** Additional Terms for counsel to draft: deliverables assigned "to the extent rights exist"; core and packs as proprietary pre-existing materials, with a perpetual licence for every client to keep and run what it has (owner, 2026-11-30; value 9); no promise that AI-written parts are copyrightable (S-359, US only, reads human review alone as not authorship); a **process warranty** in place of a flat non-infringement promise; provider indemnities described, never passed on [S-356, S-358].
- **Process warranty:** no knowing copying; dependencies checked against the allow-list; where the snippet scan is on, matches the scanner reported at the configured threshold were decided by a person.
- **Remedy after delivery:** on notice of a match, from a scanner or a third party, we replace or remove the code, inside the cap.
- **Cap:** one general cap covers the remedy. A higher IP cap only with the broker letter in hand, never above the insured limit. The cap amount is deferred at this early stage.
- **Before the first paid install** (owner, 2026-11-30): counsel and an insurance broker are engaged. With no written AI cover: the general cap only, no IP cap, and we ask a second broker.
- **If a buyer's security team rejects the kit:** Line B. The client holds the host and the provider contracts.

## Licence and snippet checks
| Check | Default | Where | On a hit |
|---|---|---|---|
| Dependency licences | **On** | A required check on every pull request, named in `mergeTiers.*.require`. The client's existing tool if it has one; else the kit template | The check fails; the run swaps the dependency. Results in the job summary (read-only token) |
| Snippet scan (SCANOSS) | **Off** | Only with the client's written yes on the sheet, and after a spike shows what the public knowledge base receives [S-447] *(spike)*. Runs on the **protected branch after merge**, never on `factory/**` | Opens a tracker item for a person |

- **No auto-rework.** No run ever receives a snippet score, so none can rename code until the score drops. A hit is a non-member item: it starts no run until a member accepts its brief (signals invariant 1).
- **Decisions are always-human.** Allow-list, threshold and snippet decisions live in one file, `.github/licence-policy.yml`. `.github/**` is a built-in always-human path and the App cannot push it (spec, identity). The job reads it from the protected branch.
- With the scan off, the warranty's snippet line is struck and the sheet says so.

## SOC 2
Not started. **Trigger:** a named buyer asks for a report in writing. Scope then: Security criterion, the factory service only, the model provider as a subservice organisation [S-361]. Cost and sequencing are in S-440.

## Invariants
Pointers only; none new.
1. Pinned provider and plan, no fallback: security invariant 6.
2. `.github/**` and `.factory/**` always human: spec, identity.
3. No agent approves or merges: value 6, F-006.
4. Non-member items start no run before accept: signals invariant 1.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Licence check | Kit template | Kit template | Client's own tool |
| Snippet scan | Off | Off; on with a written yes | Client's own scanner |
| DPA | Common Paper | Common Paper | Client paper, inside the floor |
| Incident contact | Founder | Client security contact | Client security team |
| SOC 2 | No | No | On a named buyer's written request |

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to use | Pass: five kit items, each with a named use; one policy file |
| 2 | Own tool, same actions at every door | Pass: files in git and CI checks; no new action |
| 3 | Vendor replaceable by configuration | Pass: no provider number or name is fixed text; scanners are the client's CI config. The notice step is contractual |
| 4 | Nothing written that exists | Pass: standard DPA, contract and scanners. The Additional Terms are the thin layer, written by counsel |
| 5 | Holds if the agent is fooled | Pass: decisions sit where the App cannot push; no run sees a snippet score. Provider terms are contract-enforced, and the sheet says so |
| 6 | Finishes alone; widening is human-merged | Pass: checks are fixed; a snippet hit queues for a person without stopping other runs |
| 7 | Non-engineer, no local setup | Pass: one page, read in the forge |
| 8 | Evidence from an executed run | Pass: check results, review record, stamps |
| 9 | Client holds it if we leave | Pass: sheet, policy file and CI job are in the client's repos. Rests on the perpetual client licence for core and packs (owner, 2026-11-30) |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Snippet decisions could auto-merge | A, B, C | One file under `.github/**` | Already always-human; no spec delta |
| Retention misstated | A, B, C | Pointers to decisions 27 and 28; dumps and "until deleted" stated | Numbers drift; three were wrong |
| Sources read as legal conclusions | A | "Sources say", counsel confirms | Not legal advice |
| "Reviewed" untrue on auto-merge | A | Per-tier wording; approver is the forge review record | Honest promise |
| No incident path | C | Forwarding mailbox, backstop, template (the backstop was dropped by the owner, 2026-11-30) | Blocker; reuses operator-model's backstop |
| "No personal data" | C | Categories named; data-subject path | It was wrong |
| Snippet promise and evasion | B, C | Off by default; post-merge; a person decides; remedy clause | Thinner and safer than three modes |
| Public knowledge base by default | B, C | Written yes after a spike | Unverified what is sent |
| Provider terms change | C | Version and date; quarterly re-read; pause or swap | Sheet is a snapshot |
| Generated sheet, trust page, SBOM, VSA, Bonterms, SOC 2 plan | B | Cut | No named use yet |
| Listing matches needs a write token | A, C | Job summary; items opened from the protected branch | Keeps the read-only token check |
| Client DPA; buyer rejects kit; caps | C | Floor; Line B; one cap, tied to the insured limit | Bounded promises |

## Questions for counsel
Listed for counsel; they block first use of a document, not the design. The owner's interim positions on 1 to 4 and 7 are in the [decision log](../decisions/README.md#round-7-owner-answers-2026-11-30), Round 7 (K1 to K4). Items 5 and 6 were skipped at this early stage and stay open.
1. Are we a processor, and is the forwarded provider notice enough for the 72 hours?
2. Our EU AI Act role on Line A and Line B; does a factory under our name make us a "provider" [S-360]?
3. Does the DPA, with the standard clauses it brings in, meet the client's Art. 28 needs where the client is already under GDPR [S-438]?
4. The sub-processor notice gap (15 days against 10 business days plus 30).
5. Wording of the Additional Terms, the process warranty and the remedy.
6. Governing law, and jurisdictions beyond the US: S-359 and S-446 are US only, and S-446 is one circuit.
7. What to do if the broker will not confirm AI cover in writing.

## Owner questions (business)
Answered 2026-11-30 ([decision log](../decisions/README.md#round-7-owner-answers-2026-11-30), Round 7):
1. The client holds and pays its own accounts, GitHub and Langfuse included (C1).
2. Core and packs are proprietary; every client gets a perpetual licence to keep and run what it has (L1).
3. **Still open:** the cap amount, and whether to offer a higher IP cap at all (C6, deferred at this early stage).

Follow-ups, applied in [round 4](../decisions/README.md): security's Compliance section points to this design; new-product's baseline checklist lists the licence check; runtime states a dump retention.
