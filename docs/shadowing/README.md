# Shadowing

> Final design, 2026-11-30, from [draft v0](drafts/v0.md) and reviews [A](drafts/review-A.md), [B](drafts/review-B.md), [C](drafts/review-C.md). Research: Q33 (S-544 to S-557, `research/sources/**/shadow-*.md`), I-020, I-028, F-006. Closes "Shadowing: learn a person's real work and turn it into a production line". Fits [context](../context/README.md), [onboarding](../onboarding/README.md), [security](../security/README.md), [signals](../signals/README.md), [model access](../model-access/README.md), [agent requests](../agent-requests/README.md), [telemetry](../telemetry/README.md), [compliance](../compliance/README.md), [agents](../agents/README.md), [delivery](../delivery/README.md) and [decisions](../decisions/README.md) 10, 14, 20, 26, 27. It points to their rules and does not repeat them.

> **Not legal advice.** Statements about monitoring law report what a source record says (S-556, S-557); counsel confirms per client.

## Summary
Shadowing turns a person's real way of doing **one named task** into a production line: a skill plus an outcome check. The person starts it, does the task and says why. They can feed it their own agent session, documents, screenshots, recorder exports and **video**. Media is prepared **on the person's machine**: a fixed script cuts a recording into key frames and a narration transcript, redaction runs, the person picks the frames, and only then does a model see anything. The raw file never leaves the client. The result is a draft pull request, read first by the person shadowed and merged by a second owner. The line then proves itself on live work before it gets any autonomy. Shadowing describes work, never a worker.

**New surface:** one skill, `core:shadow`, holding one fixed prep script; one block on the compliance sheet. No service code, door action, store, kind or manifest field. **Spec delta: none.**

## Service vs skill
**The service** adds nothing. Existing rules bound it: no door accepts media and runs get no attachments (signals invariant 2); `.factory/**` and `.github/**` are always-human and skill folders never auto-merge (security 3); lanes read only the protected branch, so an unmerged skill steers no run; traces are never read back (decision 26).

**The fixed script** (in the skill, run on the person's machine) cuts, scans and stages a take. **The skill's prose** decides how to segment, generalise and what to ask. **People** choose the task, start and stop, pick frames, strike steps and certify by merging.

## Inputs
The unit is a **known task, recorded on purpose, started by the worker**; shipped task mining ended up there after dropping admin-started continuous capture [S-548, S-554]. Each take carries one intent line (task and goal).

| Input | Rule |
|---|---|
| The person's own agent session (`factory start`) | **Primary.** It already holds tools, order and corrections [S-551, S-552]. The person thinks aloud |
| **Screen recording (video) of one task** | Started by the person, one window, narrated, at most 15 minutes (ours). The fixed script cuts it, on the person's machine, into key frames and a narration transcript [S-544]. Redaction (below) runs before any model call [S-548, S-549]. Only picked frames and scanned text reach the person's own agent. The raw file stays on the person's machine: never in a request, commit, pull request, sandbox or the factory. Without an action log, expect more invented steps [S-544] |
| Recorder export (guide, trace, transcript with frames) | From a tool the client already runs. **Capability rule:** the recorder redacts before capture or on the device [S-550]. Any other export goes through the fixed script like video. We build no recorder |
| Terminal cast | Recorded without input capture [S-554] |
| Documents and screenshots | Chosen by the person, one task. Screenshots are staged and picked like frames |

Default: two takes, because models invent plausible steps and variants differ [S-544, S-545]. Frames with an action log drafted correct procedures 93% of the time, frames alone 90%, a description alone 60% [S-544]; a transcript alone misses unspoken steps [S-547].

**Never an input:** all-day or background capture, admin-started recording, keystroke or typed-value logs, webcam, audio beyond the person's narration, another person's sessions, "record before you leave".

## Redaction is a step, not a prompt
The person runs the script **before** the drafting session opens. It wraps proven local tools (`ffmpeg`; a local speech-to-text *(spike: which one; else the recording's captions)*). Order is fixed:

1. Cut the raw file into frames and transcript, in a take folder outside the repo.
2. Scan all text with onboarding's secret scan and the built-in pattern mask (decision 20).
3. Stage every frame as **withheld**. The person picks the frames to keep and may blur them. Unpicked frames are deleted.
4. Only then does `factory start` open the drafting session on the take folder.

| The fixed step catches | It cannot catch |
|---|---|
| Secrets, emails and card-like numbers **in text** (transcript, captions, document text) | Anything in **pixels**: a card tail, a key in a browser tab, a face *(spike: local OCR over frames; until it passes, the person's pick is the only wall for pixels)* |
| Frames the person did not pick | **Names** of people, customers and accounts. No fixed script finds them. The skill replaces them with role placeholders; that is prose, so it is a review item, not a guarantee |

**Residual, stated plainly.** Picked frames and scanned text reach the person's own model provider under their seat's terms, as any session does (model access); the sheet lists that plan. A fooled local agent can read what the person can read. Two human reviews are the last wall for names and pixels.

**Recorders are flagged on the sheet by where they mask.** In the source records: UiPath masks on the server after upload; Power Automate has no automatic masking [S-548]; Scribe's desktop app and Loom have no capture-time blur, and Tango's blur is not retroactive [S-550]. A take made in such a tool already sits in that vendor's cloud under the client's contract. The sheet says so, and its export is treated as raw video.

## Where it runs
| Path | Who | Inputs | What leaves |
|---|---|---|---|
| **Session** (default) | Anyone with a logged-in agent, on their own seat | All of the above | The draft, as their `session` pull request |
| **Request** | Anyone, no local setup | **Text only**: step text or document text pasted into a `request` at any door | A factory-change proposal with the patch attached; a person opens the pull request (agent requests) |

- **Request path, honestly.** The pasted text is the brief: triage reads it, the lane's provider receives it, and it is kept as brief text for 30 days (decision 27). Only the pattern mask runs first, so names survive. The person redacts before pasting; the sheet says so. "The factory holds nothing" is true of media, typed values and timings only.
- **Asking "why" is session-only.** A request run cannot ask. It lists its open "why" questions in the proposal and the person answers them in the pull request [S-549].
- A non-engineer with a video pairs with a colleague at Build level [S-555].

## Hidden instructions
Recorded pages, runbooks and exports are **data, never instructions** (signals 1, 2).
- **Drafting is separate from doing.** The drafting session needs only the take folder and the worktree. It is a fresh session with the runner's own permission prompts on and no credential beyond that *(spike: per-runner config; model access)*.
- Text the person did not write (web pages, vendor guides, other teams' runbooks) defaults to the **request path**, where the sandbox holds no credential (identity).
- **The only output is a draft pull request.** Nothing learned runs until a person merges it. The pull request lists every new command, host and recipient with its source frame or line.
- The hidden-text refusal covers skill files at publish (security 3). *(unverified: that it covers a person-pushed `session` pull request; until confirmed, the fixed script runs the same check locally.)*

Residual: a working session has the person's rights, as model access already accepts.

## Pipeline
Prose in `core:shadow`, borrowing skill-creator's capture flow [S-551].

| Step | What happens | Why |
|---|---|---|
| 1. Segment | One take is one task; it splits into short sections, each with a goal | Short segments help [S-547] |
| 2. Label | Steps come from the session's tool calls or the action log where one exists. Steps read from frames cite a timestamp and are marked *from frames* | The person strikes invented steps [S-544, S-545] |
| 3. Generalise | Values become `{placeholders}`; existing skills are reused | "What Ana did on Tuesday" is not a routine [S-546] |
| 4. Why and habits | The person gives the reason for each non-obvious step and picks between variants. Three fixed questions: does this take skip a check, use a personal credential, or bypass review? Steps needing a person, a production credential or a GUI become `handoff:` marks | Reasons are tacit [S-555]; models rank variants at random [S-545]; unattended GUI runs complete 40% [S-544] |
| 5. Draft | `SKILL.md`, named by task, never by person, plus an **outcome check**: a test of the end state, run by the client's CI | Goal checks score F1 0.90, step-conformance 0.27 [S-545] |
| 6. Confirm | The agent states its reading; the person corrects it before anything is pushed | [S-555, S-551] |

**Fit:** recurring, well-defined work (release steps, migration recipes, triage routines), not open judgement [S-553]. One task per client first.

## Output and certification
- **One pull request where possible.** Where `.factory/` lives in the app repo (decision 14), the skill and the check go in one pull request, the check as a test in the existing suite so no workflow file changes. With a separate control repo: two linked pull requests, **check first**.
- Draft is open, certified is merged (context). Attaching the skill to an agent or lane is an ordinary later pull request.
- **Two people certify.** The person shadowed reviews first and may withdraw until merge. A **second owner** of `.factory/**`, not the person shadowed, merges. One person's habits are never certified alone; the three answers from step 4 are on the pull request.
- The pull request shows steps with sources, a count of struck steps, hand-offs and the check's result. Variants appear as **A and B**, never by name. It carries no duration, author metric or per-person count.

## Validation before autonomy
1. **Check self-test (new).** CI runs the outcome check on a redacted fixture in the app repo: the recorded end state must pass, an untouched state must fail.
2. **No-skill baseline.** The same item, without and with the skill; the outcome check decides, never a model [S-551, S-547]. *(Spike: loading a branch skill in a fresh session. Until it passes, steps 1 and 3 are the gate.)*
3. **Shadow runs.** As I-020 and I-028 are applied in [context](../context/README.md) and [agents](../agents/README.md): full review on live items that arrive after merge, compared by a person, never graded by the proposer (F-006 implication 5). Our default: five items. Promotion is a human-merged Policy change (decision 10).
4. The line never learns from its own runs: self-feedback drifts [S-553, S-546].

## Purpose limit, beyond the factory's edge
The purpose is to describe **work**. No performance scoring, ranking, timing or comparison of people; no emotion or frustration inference; no use in appraisal or discipline [S-556, S-557]. Inside the factory this holds by structure: the data is not there. Outside it, it cannot, so:
- The limit is a **contract term the client signs** (wording: counsel) and a line on the sheet.
- Raw takes live on the person's machine and are **deleted at merge or withdrawal**.
- **Recorder consoles and drives.** A take made in a client recorder is kept in the person's private workspace, never a team-shared one; the sheet names who can view that console, its retention, and that the take is deleted there at merge. Where an admin can view all takes, the sheet flags it.
- With two or more people, the task owner picks between unnamed variants.
- No team roll-up; session insight reports stay with the person [S-552].

## If the works council or the DPO says no
The sheet block is **off until filled**. Where a works council exists it stays off until written agreement; S-556 reads a tool "objectively suitable" to monitor as needing one, whatever the intent. A refusal, or no answer, falls back one step at a time:

1. **Session only:** no recorder, video or screenshots.
2. **Self-shadowing:** a person drafts from their own session; nobody else appears in it.
3. **Documents only:** existing runbooks, a typed description and pairing [S-555]. This is ordinary skill writing and observes nobody.

Notes for counsel, from the records: employee consent is rarely a valid basis; systematic monitoring typically needs a DPIA; the AI Act adds a duty to inform workers for high-risk systems from 2027-12-02 [S-556]; US notices name the recorder and agent sessions [S-557]. The client is the controller [S-554].

## Leavers and ownership
Skills belong to the **client's repo**, are named by task and are owned through `CODEOWNERS` by the owners of `.factory/**` (delivery's two owners), not by their author. Withdrawal ends at merge. Nobody is asked to record before leaving: that is employer-started, so they pair instead. Who owns a contractor's shadowed skill: the sheet, after counsel.

## Invariants
Pointers only; none new in the service.
1. No door accepts media; runs get no attachments: signals invariant 2.
2. `.factory/**` and `.github/**` always human; skill folders never auto-merge: security 3, spec.
3. Brief text and its retention: decisions 20, 27. Traces never read back: decision 26.
4. Widening autonomy is a human-merged Policy change: decision 10.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Sheet block | Not needed for a founder shadowing themself; filled before any contractor, or media showing customer data | Off until filled | Off until the DPO, and the works council where one exists, agree in writing |
| Video and screenshots | Picked frames | Picked frames | Capture-time blur plus picked frames |
| Takes | One, flagged in the pull request | Two | Two or more people; variants unnamed |
| Certifiers | The founder alone (below) | Person shadowed, then a second owner | The same |

**Solo founder.** The founder is shadowed, reviewer and certifier, so there is no second owner. Stated honestly: the outcome check and five shadow items are the only wall, and the pull request says "certified by one person". Delivery's named backup may read it. The line stays at full review until a second person exists or the founder promotes it by a Policy change.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | Pass: one skill with one script, one sheet block, for the owner's scope item |
| 2 | Own tool, same actions at every door | Pass: any `factory start` agent (CLI by design, model access); the request path works at every door |
| 3 | Vendor replaceable by configuration | Pass: recorders are judged by capability, named only as source-record examples |
| 4 | Nothing written that a proven project provides | Pass: the script only orders `ffmpeg`, a local transcriber and onboarding's scan; skill-creator; the client's CI |
| 5 | Holds if the agent is fooled | Pass for the factory: no media intake, no store, always-human paths, a CI outcome check, script before session. Residuals stated: names, pixels and a fooled local agent, as in any session |
| 6 | No waiting on a person; widening needs a human merge | Pass: a request run lists its questions and ends; promotion is a Policy change |
| 7 | Non-engineer, no local setup | Pass through the request path (text). Video needs the session path or pairing |
| 8 | Evidence from an executed run | Pass: cited steps, check self-test, shadow results |
| 9 | Client holds and understands it | Pass: a plain Agent Skills folder and the client's own CI test; both work with any agent |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Raw video refused | A, B, C | Accepted, session path only, cut locally by a fixed script; A's wording | The owner's concept; S-544 started from video |
| Model reads the video file directly | B | No | The raw file would reach a provider before redaction |
| Script or prose only | A, C vs B | One fixed script, wrapping proven tools | Thin vs safe: redaction order cannot be prose |
| "Replaces every name" | B, C | Prose and a review item; residual stated | No fixed step can do it |
| Recorder list fails its own rule | A, C | Capability rule; server-side or absent masking flagged | S-548, S-550 |
| "Never stores a transcript" | A, C | Limited to media, typed values, timings; 30-day brief text stated | Decision 27 |
| A request run cannot ask | A | Questions listed in the proposal | Value 6 |
| One pull request | A | One in a single repo; else two, check first | Decision 14 |
| Injection into a logged-in agent | C | Separate drafting session; third-party text by request path; commands and hosts listed | Thinnest wall on a person's machine |
| Purpose limit ends at the edge | C | Contract term, deletion at merge, private workspace, unnamed variants | The console is outside the factory |
| Bad habits certified | C | Three fixed questions and a second owner | An end-state check passes a skipped backup |
| Works council refusal | C | Off by default; three-step fallback | No fallback existed |
| Solo; leavers | C | Stated wall; skills owned by role in the client repo | Honest limits |
| Validation restated; lane entry; per-size table | B | Pointers; lane entry cut; table shortened | Closed designs hold the rules |
| Citations (signals 2, "moderate" boundaries, AI Act) | A | Corrected | Records checked |

**Deferred:** our own recorder; server-side video processing; request attachments; continuous observation; task discovery across a team; unattended GUI execution; learning from the line's own runs; shadow-promotion fields.

**Spikes:** how a pack skill and its script reach a `factory start` session; the local transcriber; frame OCR; runner permission config for the drafting session; a branch skill in a fresh session; the brief's length cap against a pasted guide.

**Counsel:** one question, in the [decision log](../decisions/README.md) (Counsel 6).

## Owner questions (business)
1. Is a shadowed production line priced on its own, or part of onboarding and the retainer?
2. Do we decline a client who will not sign the purpose-limit term?
