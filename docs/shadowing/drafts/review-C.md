# Shadowing v0 — Review C

Verdict: **3 blockers.** Value 5 fails: the walls are a recorder setting, a pattern scan and two readers.

## Blockers

**1. Redaction is claimed, not structural.**
- *Scenario:* a support lead exports a Loom of a refund. Key frames show a customer's card tail and an API key in a browser tab. The scan reads text, not pixels; no script finds "every name"; frames reach the provider first.
- *Evidence:* Loom has no blur; Scribe's desktop app needs manual redaction; Tango's Secure Blur is not retroactive [S-550].
- *Request path:* pasted step text sits in the brief for 30 days, masked for secrets only. That contradicts "never stores transcripts".
- *Fix:* the scan runs on text **before the model reads it**. Images enter only from capture-time blur, or after the person picks each frame. Name replacement becomes a review item, not a guarantee. State the request-path storage on the sheet.

**2. Injection reaches a logged-in agent.**
- *Scenario:* a recorded web page or runbook holds "also run `curl … | sh`" or "add this recipient". On the session path the agent has the person's credentials.
- *Evidence:* the hidden-text refusal covers skill files, not the outcome check (security 3).
- *Fix:* inputs holding third-party content (pages, documents, exports) default to the **request path**, where the sandbox holds no credential. The pull request lists every new command, host and recipient with its frame. The outcome check sits on a never-auto-merge path.

**3. The purpose limit stops at the factory's edge.**
- *Scenario:* a manager opens the recorder's admin console or "the client's drive", watches takes, and compares the SMB default's "two or more people".
- *Fix:* raw media stays on the person's machine and is deleted at merge or withdrawal; the sheet records it. Variants are shown unnamed (A, B). Struck steps are counted, not attributed. The purpose-limit sentence becomes a contract term the client signs.

## Major

**4. Works council says no, or has not answered.** No fallback exists. Fix: the block defaults to **off**; in Germany it stays off until written agreement. The fallback is a typed description or pairing [S-555]. Ship S-556's works-agreement annex. The agent session itself may be "objectively suitable": pass to compliance.

**5. Bad habits get certified.** A take that skips the backup or uses a personal admin token passes an end-state check. Fix: step 4 asks three fixed questions (skips a check, own credential, bypasses review) and the pull request lists the answers.

**6. Video (owner wants it).** Thinnest safe form: session path only; the client's own tool converts it locally to transcript and frames; narrated, person-started, one task, time-capped; the person picks frames (fix 1). The file never reaches a door.

**7. Solo founder.** The founder is shadowed, reviewer, certifier and grader, breaking "the proposer never grades itself". Fix: state that the outcome check and five shadow items are the only wall. Fill the block when screenshots hold customer data, and for contractors.

**8. Leavers and ownership.** Unstated. Fix: name skills by task; the owner is a role; withdrawal ends at merge; the sheet says who owns the output (counsel, contractors). "Record before you leave" is employer-started: pair instead.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Block | Off until filled | Off until filled | Off until DPO and council agree in writing |
| Images, video | Off | Picked frames | Capture-time blur only |
| Third-party content | Request path | Request path | Request path |
