# Shadowing v0 — Review B (thinness)

**Verdict:** thin. One blocker: the draft refuses video, which the owner has named as an input. Video fits with **no new surface**.

## Issues

**1. Blocker — video is refused; the owner wants it.** "Never an input: raw video", Deferred "a video pipeline" and open question 1 contradict the scope. The refusal is overstated: S-544 cut video into key frames, and intent + key frames scored correctness 0.90 against 0.60 for a description (0.93 with an action log).
**Fix (skill prose only, session path only):**
- Add an Inputs row: *Screen recording of one task (any recorder or the OS recorder the person already has) — the person's own agent reduces it on their machine to key frames plus narration; the file never leaves the machine.*
- Three ways, cheapest first, chosen by the skill: (a) the recorder's own export (Loom transcript and frames; already in the draft); (b) the person replays the video and pauses to narrate in the session, pasting screenshots (zero tooling); (c) the agent runs `ffmpeg` scene-change sampling locally and uses the recording's captions; an agent whose model reads video natively may read the file directly (S-544 authors expect this to do better).
- `ffmpeg` is a tool on the person's machine, like `git`; if absent, use (b).
- Pipeline step 2 changes from "not from pixels" to: steps taken from frames cite a timestamp and are marked *from frames*; with no action log, two takes are required (hallucinated steps roughly double without the log, S-544).
- Request path unchanged: no door accepts media (security 1). A non-engineer with a video uses the draft's existing pairing rule, or pastes the recorder's step text.
- "Never an input" keeps the rest. Deferred becomes "a *service-side* video pipeline". Open question 1 closes.

**2. Major — redaction for video needs a rule, not a mechanism.** OS recorders have no capture-time blur, and the fixed scan reads text, not frames. Fix: the sheet's "inputs allowed" gains *video (own recording, single window)*; on for Solo and Startup, off for SMB until the sheet says so. The skill asks for one window, trimmed. Add frames to the "Honest limit" line.

**3. Major — the "fixed check script" does two jobs.** The secret scan is onboarding §3's: point to it. Deterministically replacing every person, customer and account name is a new tool no source supports: make it skill prose, with the two human reviews as the wall (values row 5 admits this).

**4. Major — validation restates closed designs.** Step 3 is I-020/I-028 (context, agents): a pointer plus the one default (five items). Step 2 hangs on an open spike and repeats step 3's purpose: optional skill prose, not a gate. Step 1 is new; keep.

**5. Minor — restatements.** "Service vs skill" and "The factory never stores" repeat security 1 and 3, signals, decision 26 and telemetry. Keep one sentence and links. New invariants: **none**; say so.

**6. Minor — lane entry.** "One `lanes.<name>` entry" has no named client. Output is the skill and the check; attaching it is an ordinary later pull request.

**7. Minor — counsel notes** (EU, Germany, US) move to compliance's "Questions for counsel". Fold the sheet block into the existing "Retention and personal data" row.

**8. Minor — per-size table.** Only recorder exports, video and takes differ: three lines.

**9. Minor — `docs/shadowing/README.md` already holds a copy of this draft.** Replace it at finalisation.

## Surface after fixes
New: the `core:shadow` skill (prose; reuses onboarding's scan) and one hand-filled sheet row. No service code, door action, store, field, invariant or script of ours. **Spec delta: none**; video adds nothing to it.
