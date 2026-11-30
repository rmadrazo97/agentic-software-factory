# Compliance and Legal — Design Draft v0

> Status: **draft for review** · 2026-11-30 · Research: Q18, Q7 (S-356 to S-362, S-436 to S-449) · Builds on: [security](../security/README.md) (Compliance), [identity](../identity/README.md), [telemetry](../telemetry/README.md), [context](../context/README.md), [runtime](../runtime/README.md), [new-product](../new-product/README.md), [decisions](../decisions/README.md) 27 and 28

> **Not legal advice.** This is a design for a consulting kit. Every document below needs counsel, and the insurance step needs a broker, before the first paid use. All source claims are summarised reads, not verified against the original texts; law and provider terms move, so each is re-read at signature.

## Summary
A small vendor whose agents read client code gets asked the same questions: does our code train a model, who else sees it, who reviewed the output, who owns it, and what happens if it copies someone. We answer with **facts the factory already records** and **standard documents we fill in but do not write**. Each client gets a one-page "AI use and compliance" sheet at signature. Behind it sit a standard DPA, a standard services contract with a short AI schedule, a trust page and one CI job that scans every change for licences and copied code. We promise process (scanned, reviewed, disclosed), never "this code cannot infringe". SOC 2 waits until a named buyer asks. New surface: **nothing in the service or the spec**; five kit documents, one CI job template, one broker letter.

## Factory behaviour or consulting document
| Part | Kind | Built from |
|---|---|---|
| Provider and plan per run | Factory, exists | Security invariant 6 |
| Requester and agent stamps; review and merge record | Factory and forge, exist | Identity; the client's pull-request history |
| Retention numbers | Factory, exist | Decisions 27, 28 |
| Licence and snippet scan, SBOM | Client CI job (kit template) | Proven scanners [S-447] |
| The sheet | Kit template; facts table generated | Model map and deployment config |
| Trust page, DPA cover page, questionnaire | Kit documents | The sheet and the security invariants |
| Services contract, AI schedule | Kit documents | Standard texts [S-444] |
| Insurance confirmation | Owner task | Broker [S-362] |

## The sheet
One page, a file in the client's git beside the model map, handed over **at signature, not on request** [S-449]. It doubles as the contract's AI schedule [S-445] and as the AI-use inventory insurers ask for [S-362].

| Block | Content | Source |
|---|---|---|
| Providers and terms | Provider, plan, who holds the contract. Commercial terms only, never a consumer seat: no training on client content [S-356, S-357, S-358] | Model map |
| Sub-processors | Model provider, forge, sandbox host, telemetry backend, snippet knowledge base | Generated; changed in the same pull request as the model map |
| AI data answers | Five fixed lines, below | Fixed text plus generated values |
| EU AI Act role | Line A: we are the deployer. Coding agents are not high-risk by default. AI-literacy record: the onboarding walkthrough and who attended. No per-person scoring. The factory sends nothing to customers (decision 22), so no bot to label [S-360] | Fixed text |
| Retention | Provider: 30 days standard, zero retention only where the plan has it, never promised by default [S-356, S-442]. Run-log text 30 days, text-free rows 12 months. Traces follow the client's own Langfuse plan. Sandboxes are destroyed at run end | Decisions 27, 28; runtime |

**AI data answers** [S-437], liftable into any questionnaire:
1. **Training:** none, by provider contract.
2. **Retention:** the block above; code and history stay in the client's git.
3. **Models and fourth parties:** the pinned provider and plan, recorded per run; no fallback to other terms.
4. **Human review:** fixed merge tiers; no agent approves or merges; auto-merge is off unless the client turned it on, and the sheet says which tiers are on.
5. **Prompt injection:** credentials stay outside the sandbox, egress is allow-listed, all input is data.

A provider swap stays a configuration edit (value 3) **plus a notice step**: a sub-processor change needs notice and an objection window [S-438]. The pull-request template carries one line for the notice date.

## Trust page, DPA, questionnaire
- **Trust page.** One static page of ours, no trust-centre product [S-441]: "how a run touches your code" in one paragraph [S-442], the security invariants as plain facts, the AI data answers, the DPA, and how to request the rest. It is the "security policy URL" the DPA needs before any certification exists [S-439].
- **DPA.** Common Paper DPA v1.1 (CC BY 4.0, attributed), terms unedited, cover page pre-filled [S-439]. It brings in the EU standard clauses, which meet GDPR Art. 28 [S-438]. Data categories: source code, commit metadata, issue text; we process no personal data on purpose. The sub-processor field points at the sheet. If the client prefers its own DPA, we sign that [S-356].
- **Questionnaire.** One VSA CORE 2027, answered about ourselves, filled at the first buyer request and refreshed yearly [S-436]. **Licence limit:** the VSA text may not be used "in connection with a security consulting" service, so blank VSA files never ship in the kit or sit in a client repo. Line B clients get the AI data answers to paste into their own forms. CAIQ-Lite only when a buyer names it.

## SOC 2
Not started by default (value 1). **Trigger:** a named buyer requires a report in writing, or runs bank-style level 3 due diligence [S-437]. Then: Security criterion only, the factory service only, the model provider carved out as a subservice organisation [S-361], and straight to a three-month Type 2 unless that deal needs a Type 1 now [S-440]. Budget about $25,000 to $30,000 for the first year [S-440]. Most evidence is a by-product of runs; it must be exportable from whatever compliance tool is used. AI-specific criteria are only an exposure draft, for engagements from 2027-12-31 if approved [S-361].

## Services contract
- **Standard, not bespoke:** Common Paper PSA, cover page only (CC BY) [S-444]. Bonterms is the fallback if counsel prefers its open-source clause [S-443].
- **Ownership:** deliverables assigned to the client "to the extent rights exist". Core and packs are pre-existing materials, licensed so the client can keep running them if we leave (value 9). No warranty that AI-written parts are copyrightable [S-359].
- **Narrowed IP warranty:** the standard's flat non-infringement promise is replaced by process promises: no knowing copying; every delivered change scanned, with copyleft matches removed and other matches attributed; provider filters left on [S-358]; a human-merged record for every change outside auto-merge. Provider indemnities exclude modified and combined output, so they are described and never passed on [S-356, S-358].
- **Caps:** general cap at fees paid [S-444]; the IP indemnity for agent-written code capped at a higher fixed amount, not unlimited [S-443].
- **Open source:** one SOW line pre-authorises permissive licences listed in the delivered SBOM [S-444].
- **AI schedule:** the sheet. It classifies our use as outcome-driving in a closed system, so consent is given once, not per use [S-445]. It states the measured residual plainly: a small share of generated functions can closely match public code [S-448].

## Licence and snippet scanning
One job template in the **client's CI**, on every pull request; the factory builds nothing [S-447]. Models cannot be asked where code came from: they score near zero on copyleft origin [S-448], and near-verbatim copying is the legal exposure left open [S-446].

| Check | Default tool | Result |
|---|---|---|
| Dependency licences | ScanCode | Fails on a licence outside the allow-list; copyleft is never on it by default |
| Copied snippets, on the diff | SCANOSS | Fails on a copyleft match above the score threshold; other matches are listed with licence and attribution in the pull request |
| SBOM | Same job | SPDX or CycloneDX file attached to every delivery |

- The check name goes into the existing `mergeTiers.*.require` and branch protection. A failed scan is a failed check: the run reworks it without a person (value 6).
- The allow-list sits in the workflow file, which the App cannot push (identity). Snippet decisions are read from the protected branch, never from the pull request under test.
- The public snippet knowledge base receives fingerprints of client code. The sheet records the client's yes; otherwise the engine is self-hosted or the scan is off, and the contract's snippet promise is struck [S-447].
- The job needs no secrets, so it passes the four CI checks (security). Tools are swappable in CI config.

## Disclosure and evidence of human review
Disclosure is up front: the sheet says agents write most of the code [S-449]. Evidence already exists per change: the service's requester and agent stamps, the checks that ran, the scan result, and the forge's own record of who reviewed and merged. That record also supports the client's copyright position: human briefs, human edits, human selection [S-359]. Records on request [S-445] come from the pull-request history and the 12-month run rows. Brief text expires after 30 days, so the kit promises nothing that depends on it.

## Insurance
Before the first paid install and at every renewal, the broker confirms **in writing** that tech E&O and cyber cover services performed with AI tools, with no AI exclusion or narrowing definition [S-362]. Whatever insurance says, the contract caps are the real limit.

## Spec delta
**None.** No component, kind, field, door action, store or invariant. One possible addition if review asks: the snippet-decision file on the built-in never-auto-merge list. Follow-ups elsewhere: security's Compliance section points here; `HANDOVER.md` links the sheet.

## Values review
| # | Test | Answer |
|---|---|---|
| 1 | Surface counted, tied to use | Yes: five documents, one CI job, one letter. Questionnaire and SOC 2 wait for a named buyer |
| 2 | Own tool, same actions at every door | Yes: files in git and checks on pull requests; no new action |
| 3 | Vendor replaceable by configuration | Yes: scanners and providers are config; the sheet regenerates. The notice step is legal, not technical |
| 4 | Nothing written that exists | Yes: standard DPA, contract, questionnaire and scanners |
| 5 | Holds if the agent is fooled | Yes: a CI gate and provider contracts, not a prompt not to copy |
| 6 | Finishes without a person; widening is human-merged | Yes: the scan is a fixed check; the allow-list is outside the App's reach |
| 7 | Non-engineer, no local setup | Yes: one page, readable in the forge |
| 8 | Evidence from an executed run | Yes: scan result, SBOM and stamps come from the run and its CI |
| 9 | Client holds it if we leave | Yes, except the VSA answers, which the licence keeps with us; they describe us, not the client |

## Questions for the owner and counsel
Listed, not decided.

**Owner**
1. Who holds the model and forge contracts (security question 1)? If the client does, the provider is their processor, not our sub-processor, and the sheet and DPA change.
2. Framework licence terms for core and packs (vision question 3): the contract's pre-existing-materials clause depends on it.
3. The higher cap amount for the IP indemnity, and whether to offer one at all.
4. Is the snippet scan on by default, given the public knowledge base and the triage load (roughly 1 to 2% of non-trivial functions [S-448], unmeasured on our runs)?
5. Keep the 12-month audit rows (decision 27 veto)? The sheet quotes the number.

**Counsel**
1. Line B: the client is the deployer. Does installing a factory under our name make us a "provider" under the AI Act [S-360]? Are we a processor at all once only named operators have access?
2. Notice periods: the DPA gives clients 30 days to object to a new sub-processor; the provider gives us 15 [S-439, S-356]. Change the cover page, or accept the gap?
3. Does the VSA licence limit bar a consulting firm from answering the questionnaire about itself [S-436]?
4. Wording of the narrowed warranty and whether buyers will accept it [S-444]; Common Paper or Bonterms.
5. A repo path as the DPA's sub-processor "URL"; governing law; jurisdictions outside the US and EU, since the copyright and case-law sources are US only [S-359, S-446], and the Copilot contract claims are still pending.
6. The insurer's written confirmation: wording, and what to do if it is refused.
