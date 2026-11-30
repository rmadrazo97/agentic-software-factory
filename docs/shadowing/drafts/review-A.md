# Shadowing v0 — Review A (correctness and alignment)

> 2026-11-30 · Checked against S-544 to S-557, the values, the spec and the closed designs.

## Issues

**1. Blocker — raw video is refused; the scope and the sources say accept it.**
- SCOPE's row reads "recordings, screenshots, documents, sessions"; the owner's concept names videos.
- "Raw video is the weakest form [S-544, S-547]" is in neither record. S-544 *started* from video, cut into key frames: 0.90 correct with frames, 0.93 with the action log, 0.60 from a description. S-547: structured visual segments help; the **transcript alone** does not.
- The safe route is sourced: redact on the device before anything leaves, raw media stays in the client's environment [S-549]; "before it leaves the device" [S-548]; worker-started, one task [S-554]; narration supplies the why [S-550].
- The sandbox cannot do it without new surface: runs never get attachments (signals invariant 2) and request attachments are deferred. So video is session-path only.

**Fix.** Delete "or raw video" and the sentence after it. Add an Inputs row:

> **Screen recording (video) of one task** · started by the person · A fixed script in `core:shadow` cuts it, on the person's machine, into key frames and a narration transcript [S-544]. The secret scan and role placeholders run over the text, and the person strikes or blurs frames, before any model call [S-548, S-549]. Only those frames and that text reach the person's own agent. The raw file stays on the client's machine or drive: never in a request, commit, pull request, sandbox or the factory. Without an action log, expect more invented steps [S-544].

Move "a video pipeline" in Deferred to "server-side video processing". Rewrite open question 1. Value 7 still passes through the request path (step text), not through video: say so.

**2. Major — the recorder row lists tools that fail its own rule.** UiPath masks on the server after upload; Power Automate has no automatic masking [S-548]. Scribe's desktop app has no pre-capture blur; Tango's setting is not retroactive [S-550]. No Loom redaction is recorded. *Fix:* state the rule as a capability (redaction before capture or on the device); any other export is handled like video (person strikes before a model call).

**3. Major — "never receives or stores a transcript or action log" is false on the request path.** Pasted step text is the brief: read by triage, sent to the lane's provider, kept 30 days (decision 27). Only the pattern mask runs first (decision 20), so names survive and "redaction comes first" fails there. *Fix:* limit the claim to media, typed values and timings; say the person redacts before pasting; "by structure" holds for the session path only.

**4. Major — pipeline steps 4 and 6 need the person; a request run cannot ask.** *Fix:* the run lists open "why" questions in the proposal; the person answers in the pull request [S-549].

**5. Major — one pull request cannot hold skill and check.** The skill lives in `.factory/skills/` (control repo, decision 14); the check lives in the app repo, and a new CI job is `.github/**`, always-human. A run mounts one repo. *Fix:* two pull requests, check first.

**6. Minor — citations.**
- "No door accepts media (security 1)": invariant 1 is about stores. Cite signals invariant 2.
- "Boundary detection is weak [S-545]": the record says moderate (0.80 to 0.85).
- Hidden-text refusal acts at service publish; confirm it covers a person-pushed `session` pull request.
- EU note omits the AI Act duty to inform workers (high-risk from 2027-12-02) [S-556].

**7. Minor — validation 1** reads as a stored end state. Say: a redacted fixture in the app repo.

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass |
| 2 | Own tool, same actions | Pass; `factory start` is CLI-only by design (model access) |
| 3 | Vendor by configuration | Pass, once issue 2 names capabilities |
| 4 | Borrow | Pass; the frame and transcript script must wrap proven local tools |
| 5 | Holds if fooled | **Fail** until issue 3; the local script is agent-invoked, so the residual stands |
| 6 | No waiting; human-merged widening | **Fail** on the request path until issue 4 |
| 7 | No local setup | Pass (request path) |
| 8 | Executed evidence | Conditional on spike 2 |
| 9 | Client owns | Pass |

Checked and correct: 93/60, 0.90/0.27, 40%, random ranking, drift, asciinema input capture, I-020/I-028 wording, retention, levels, lane fields, legal notes.
