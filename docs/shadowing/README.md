# Shadowing — Design Draft v0

> Status: **draft for review** · 2026-11-30 · Research: Q33 (S-544 to S-557, `research/sources/**/shadow-*.md`); I-020, I-028, F-006 · Builds on: [context](../context/README.md), [onboarding](../onboarding/README.md), [security](../security/README.md), [model access](../model-access/README.md), [agent requests](../agent-requests/README.md), [telemetry](../telemetry/README.md), [compliance](../compliance/README.md), [agents](../agents/README.md), [factory-as-code](../factory-as-code/README.md), [new product](../new-product/README.md). It points to their rules and does not repeat them.

> **Not legal advice.** Statements about monitoring law report what a source record says (S-556, S-557); counsel confirms per client.

## Summary
Shadowing turns one person's real way of doing **one named task** into a production line: a skill, an outcome check and, if needed, a lane entry. The person starts it, does the task, and explains why. Their **own agent, on their own machine**, drafts the skill from that session or from exports of a recorder the client already uses. The draft is a pull request that the person reads first and the owner merges. The line then proves itself on live work before it gets more autonomy. The factory **never receives or stores** a recording, transcript, screenshot or timing, so it holds nothing that could rate a person.

**New surface:** one skill, `core:shadow` (with one fixed check script), and one block on the compliance sheet. No service code, component, store, kind, manifest field or door action. Spec delta: **none**.

## Service vs skill
**The service enforces nothing new.** The existing rules already bound it:
- No door accepts media and no store outside git exists (security 1), so a trace has nowhere to land.
- `.factory/**` is always-human; skill folders never auto-merge; hidden text is refused (security 3).
- Lanes read only the protected branch, so an unmerged skill steers no run.
- Request text is data; a run starts from the accepted brief (signals 1, 2).
- Traces are never read back (decision 26); scheduled runs get counts, not text (context invariant 4).

**The skill decides** how to segment, label, generalise and what to ask. **People** choose the task, start and stop, strike steps, pick the variant, and certify by merging.

## Inputs
The unit is a **known task recorded on purpose**, several takes, started by the worker. That is where shipped task mining ended up, after dropping admin-started continuous capture [S-548, S-554].

| Input | Use | Rule |
|---|---|---|
| The person's own agent session (`factory start`) | **Primary.** It already holds tools, order, corrections and formats [S-551, S-552] | The person thinks aloud; the transcript stays on their machine |
| Recorder export: Scribe or Tango guide, UiPath or Power Automate trace, Loom transcript with key frames | Work done outside an agent | Only from a tool the client already runs, with admin-enforced redaction on and an app allowlist [S-550, S-549]. We build no recorder |
| Terminal cast (asciinema) | Hand-run command-line routines | Recorded without input capture [S-554] |
| Documents and screenshots | Existing runbooks, checklists, examples | Chosen by the person, one task only |

Each take carries **one intent line** (task and goal). Procedures drafted from intent, key frames and an action log were correct 93% of the time against 60% from a description alone [S-544]; transcripts alone miss unspoken steps [S-547, S-550]. Default: two takes, because models hallucinate plausible steps and variants differ [S-545].

**Never an input:** all-day or background capture, admin-started recording, keystroke or typed-value logs, webcam or audio beyond the person's own narration, another person's sessions, or raw video. Video enters only as its recorder's export: raw video is the weakest form [S-544, S-547].

## Where it runs
| Path | Who | Where the trace is read | What leaves |
|---|---|---|---|
| **Session** (default) | Anyone with a logged-in agent | Their machine, their own agent, their own seat ([model access](../model-access/README.md)) | The draft, as their `session` pull request |
| **Request** | Anyone, no local setup | Nowhere: the person pastes the recorder's **step text** into a `request` at any door; a run in the client's sandbox drafts from the accepted brief | A factory-change proposal with the patch attached; a person opens the pull request ([agent requests](../agent-requests/README.md)) |

- **Redaction comes first.** The recorder blurs at capture [S-550]; the skill's fixed script then runs the onboarding secret scan and replaces every person, customer and account name with a role placeholder before the draft is written. Other people in a trace are never named (onboarding §2).
- **Raw media stays with the client**: on the person's machine or the client's drive, under the client's retention. It is never committed, attached to an item, cached or shared between runs.
- **Honest limit:** on the session path, redacted frames and text reach the person's own model provider under their seat's terms, as any session does. The sheet lists that plan.
- A paste too long for the brief becomes a session with a colleague at Build level: pairing, as in apprenticeship [S-555].

## Pipeline
All steps are prose in `core:shadow`, borrowing the open-source skill-creator's capture flow [S-551].

| Step | What happens | Why |
|---|---|---|
| 1. Segment | One take is one task, so no task-boundary guessing; the take splits into short sections with a goal each | Boundary detection is weak [S-545]; short segments help [S-547] |
| 2. Label steps | Steps come from the action log or the session's tool calls, not from pixels. Each cites its turn or frame | The person can strike invented steps [S-545] |
| 3. Generalise | Values become `{placeholders}` with an inputs table; an existing skill is reused where a sub-routine already exists | "What Ana did on Tuesday" is not a routine [S-546] |
| 4. Why and hand-offs | The person gives the reason for each non-obvious step and picks between variants. Steps that need a person, a production credential or a GUI become `handoff:` marks | Reasons are tacit [S-555, S-549]; models rank variants at random [S-545]; unattended GUI runs complete 40% [S-544] |
| 5. Draft | `SKILL.md`, plus an **outcome check**: a script or test in the app repo, run by the client's CI, that tests the end state (file, record, tag, message) | Goal checks score F1 0.90; step-conformance checks 0.27 [S-545] |
| 6. Confirm | The agent states its reading of the work; the person corrects it before anything is pushed | Joint interpretation [S-555, S-551] |

**Fit:** recurring, well-defined work first (release steps, migration recipes, triage routines), not open judgement [S-553]. One task per client to start (context, "Start small").

## Output and review
- A **draft** is an open pull request; **certified** is merged (context). It holds the skill, the check and, at most, one line adding the skill to an agent or one `lanes.<name>` entry, using existing fields. Default: no new lane.
- **The person shadowed reviews first** and may withdraw it; the `.factory/` code owner merges. Always full review.
- The pull request shows each step with its source, the struck steps, the hand-offs, and the check's result. It carries no author metric, duration or count.

## Validation before autonomy
1. **Check self-test.** CI runs the outcome check against the recorded end state (must pass) and an untouched state (must fail).
2. **No-skill baseline.** The same item is run in two fresh sessions, without and with the skill; the outcome check decides, never a model [S-551, S-547]. *(Spike: loading a branch skill in a fresh session.)*
3. **Shadow, then promote** (I-020). After merge the line runs at full review on live items that arrive later. The person compares its result with what they would have done; the proposer never grades itself (I-028, F-006 implication 5). Our default: five items. Promotion is a human-merged Policy change.
4. **No self-learning.** The line never induces routines from its own runs: self-feedback drifts [S-553, S-546]. Later lessons use the context paths.

## Purpose limits
The only purpose is to describe **work**, never a worker.
- No scoring, ranking, timing or comparison of people; no emotion or frustration inference; no use in appraisal or discipline [S-556, S-557].
- No team roll-up of session reports; insight reports stay with the person [S-552].
- These hold by structure: the data does not exist in the factory.

**The factory never stores:** recordings, frames, screenshots, transcripts, action logs, typed values, timings, per-person statistics, intermediate segments or recorder credentials. It keeps what any work item keeps: the merged files in the client's git, the pull request, and on the request path the masked brief for 30 days (telemetry).

## Compliance sheet
One new block, filled by a person: shadowing on or off; inputs allowed; recorder tools and their redaction setting; where raw media lives and for how long; the purpose-limit sentence above. Notes for counsel:
- **EU:** employee consent is rarely a valid basis; opting in is a safeguard, not the basis. Systematic monitoring typically needs a DPIA; the DPO decides and the sheet records the date [S-556].
- **Germany:** a tool "objectively suitable" to monitor behaviour needs works-council agreement, whatever the intent [S-556]. Ask before first use.
- **US:** the client's monitoring notice names the recorder and agent sessions (New York, Connecticut); California bars emotion inference and sole-automated discipline from 2027 [S-557].
- The client is the controller and informs staff [S-554].

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Path | Session only | Session; request for non-engineers | The same |
| Recorder exports | Off | Tools already in use | The same, after the redaction setting is checked |
| Takes | One, flagged in the pull request | Two | Two or more people; the task owner picks the variant |
| Reviewer, certifier | The founder is both | Person shadowed, then code owner | The same |
| Sheet block | Filled if anyone but the founder is shadowed | Filled | Filled; DPO and works council asked first |

## If we leave
The skill is a plain Agent Skills folder and the check is the client's own CI job. Both stay and work with any agent.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | Pass: one skill and one sheet block, for the owner's scope item; no recorder, store or field |
| 2 | Own tool, same actions at every door | Pass: any `factory start` agent; the request path works on every door |
| 3 | Vendor replaceable by configuration | Pass: recorders are inputs by export format, named in skill reference text only |
| 4 | Nothing written that a proven project provides | Pass: skill-creator, Agent Skills, the client's recorder and CI |
| 5 | Holds if the agent is fooled | Pass: no intake, no store, always-human path, outcome check in CI. **Residual:** a fooled local agent can write personal data into a draft; two human reviews are the wall |
| 6 | No waiting on a person; widening needs a human merge | Pass: a draft run ends in a pull request; promotion is a Policy change |
| 7 | Non-engineer, no local setup | Pass: the request path |
| 8 | Evidence from an executed run | Pass: cited steps, check self-test, baseline result |
| 9 | Client holds and understands it | Pass: see "If we leave" |

## Deferred
Our own recorder; a video pipeline; continuous or passive observation; task discovery across a team; unattended GUI execution of learned steps; learning from the line's own runs; team insight reports; request attachments; shadow-promotion fields.

## Open questions
1. **Owner:** raw video is refused; only recorder exports and narrated transcripts enter. Accept?
2. **Spike:** how a pack skill reaches a `factory start` session, and how a branch skill loads for the baseline.
3. **Spike:** the brief's length cap against a pasted guide.
4. **Counsel:** whether worker-started, local shadowing still needs works-council agreement, and the sheet wording.
