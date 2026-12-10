# Session notes: shipping Rusty apps through agentic-software-factory

Dates: 2026-12-04 to 2026-12-05. Written for another agent (or the factory maintainers) so the next app ships with less friction.

- **Product:** getrusty (Rusty), a catalogue of lightweight Rust alternatives to heavy desktop apps. Repo: `rmadrazo97/getrusty`, now public.
- **Factory:** agentic-software-factory (ASF). Checkout at `~/asf`, CLI `factory`, control repo `rmadrazo97/asf-gui`, factory tracker `rmadrazo97/agentic-software-factory`.

---

## 1. What the owner asked for (in order)

1. Review the earlier work, and from now on work **only through the ASF factory**. No hand-coded app changes.
2. Connect getrusty to the factory and make the repo public.
3. Two Rust skills, google `migrate-to-rust` and `erkamyaman/rust-anything`: the owner will add them to the factory later. Do **not** install the rust-anything CLI in the VM.
4. Rusty issues belong in **getrusty**, not in the factory repo. A misplaced issue (ASF#8) was recreated as getrusty#3, and ASF#8 was deleted.
5. **Main goal: ship the Maccy alternative (clipboard manager) for macOS, Windows and Linux, using the factory.**
6. Next: a native alternative to the "Explain and Send Screenshots" Chrome extension (getrusty#4).
7. "This is a factory, not something for me to manage." Be autonomous.
8. Raise the daily run cap. It is now 1000.
9. Every factory PR gets an **independent review agent** before merge.

## 2. Where things stand

| Item | State |
|---|---|
| getrusty onboarded (ASF-3 → getrusty#5, asf-gui#7) | Merged. Level 2, trigger `request` |
| AGENTS.md source-commit fix (getrusty#6) | Merged |
| Rust CI on 3 OSes plus a tag-driven release workflow (getrusty#7) | Merged (people-only change, `.github/**`) |
| GH-23: Maccy alternative v0.1.0 (getrusty PR #8) | Run `failed (checks)`. PR is open and will be replaced by GH-26 |
| GH-26: review fixes for the Maccy alternative (session PR getrusty#9, branch `session/GH-26`) | Triaged, route `brief`. **Waiting for `factory accept GH-26`** |
| Release `maccy-alternative-v0.1.0` | Not tagged yet. Comes after GH-26 merges |
| Catalogue update (downloads, status → beta), then close getrusty#3 | Not filed yet |
| Explain and Send Screenshots alternative (getrusty#4) | Not started |

## 3. What the owner had to do by hand (and why)

| Action | Why an agent couldn't |
|---|---|
| `factory accept <key>` for ASF-2, ASF-3 (onboarding), GH-23, GH-21, GH-26 | `factory accept` refuses when `CLAUDECODE` is set, even with a `!` command. It is a deliberate identity and approval gate, and I didn't bypass it. The owner runs it in a separate terminal. |
| Confirm the GitHub App install on getrusty with a passkey | Installing through the API returns 403. It was done in Chrome, and the owner confirmed with a passkey. |
| Approve deleting ASF#8 | The issue was deleted at the owner's request. |

**Biggest friction:** every factory request needs a separate accept from the owner, typed in a terminal, even when the owner asked for the work themselves. The owner is often away from the PC, so work stalls in `triaged`.

## 4. Blockers hit and how they were fixed

| # | Blocker | Fix |
|---|---|---|
| 1 | GitHub App install through the API returned 403 | Installed in the browser, owner confirmed with a passkey |
| 2 | Issue transfer from the private factory repo to public getrusty was refused | Recreated the issue as getrusty#3 and deleted the original |
| 3 | `factory accept` refuses inside agent sessions | Owner runs it in their own terminal (by design) |
| 4 | Every run failed with `harness` | Fixed by the factory session: steps run on the VM sandbox host with built-in tools (factory decision 85, issues #13 and #16) |
| 5 | Flaky `door.auth` test on factory PR #9 | Rerun passed. Filed as factory issue #15 |
| 6 | Onboarding wrote a VM-local commit SHA into AGENTS.md | getrusty#6 points it at main's `6d944b1` |
| 7 | The factory's CI credential check (`checkWorkflow`) flagged a matrix `runs-on` as `workflow-self-hosted` | Split into one job per OS with literal runner labels |
| 8 | `macos-14` runner label unsupported | Switched to `macos-latest` |
| 9 | The VM had no Rust toolchain, so Rust runs couldn't build | Installed Rust 1.91.1 (sha256-checked) to `/usr` and the GUI `-dev` libraries in the Lima VM `asf`. Documented on factory issue #5 |
| 10 | Daily run cap (10) reached | Raised to 1000 (`~/.config/asf/service.yaml` `dailyRunCap`) |
| 11 | The GH-23 fix step "fixed" CI the wrong way: it pinned an old toolchain and changed the shared `scripts/ci-rust.sh` instead of fixing one clippy lint | Reverting it is in the GH-26 brief |
| 12 | Requesting changes on PR #8 failed the run, because GH-23 had used both fix steps | New request GH-26 with a hand-over: pushed `session/GH-26` from PR #8's head and opened session PR #9, so the run starts from that code |
| 13 | Factory items for getrusty (GH-23, GH-26) also created issues in the factory repo (ASF#23, ASF#26) | Open: per-app trackers are needed (see §6) |

## 5. Independent review of the Maccy alternative (PR #8)

The review agent's verdict was "merge after fixes". These items are all in the GH-26 brief:

1. Revert `rust-toolchain.toml` and the `ci-rust.sh` change. Fix the lint at `history.rs:124` with `sort_by_key(|i| std::cmp::Reverse(i.last_copied))`.
2. Drop eframe's `wayland` feature, because `set_visible` is a no-op on Wayland and the popup can't hide.
3. Dragging the history-limit control in Settings trims and saves every frame, which loses data.
4. A read error other than NotFound is treated as missing history and wipes it. A second corruption also overwrites the `.corrupt` backup.
5. Unix permissions: data dir 0700, file 0600, because history can hold passwords.
6. README: contradictory Rust version lines, and outdated macOS 15 Gatekeeper steps.
7. macOS: activate the app when the popup shows, and hand focus back for auto-paste.
8. Windows: repaint when the window is shown after being hidden.
9. Show hotkey registration errors.
10. Set `LSMinimumSystemVersion` to 11.0.

Deferred: clipboard change-count polling, eviction of unpinned items, file-size caps, hotkey collisions.

## 6. Proposals to make the factory more seamless

1. **Owner-requested items should skip the separate accept.** When the requester is the owner, or an agent acting for the owner under a policy, triage could auto-accept up to a configured route or level, or accept from a mobile-friendly link. This is the main thing that stalls work.
2. **Per-app trackers.** Factory items for an app should create issues in that app's repo, not in the factory repo.
3. **Fix budget and review.** A "request changes" review should be able to add one fix step, or start a hand-over run automatically, instead of failing the run when fix steps are used up.
4. **Guard against "fixing" CI by weakening it.** The fix step should not change shared CI scripts or pin toolchains to make a lint pass. Flag edits outside the app's folder in the review.
5. **Toolchains in the sandbox image.** Make Rust (and the GUI `-dev` libraries) part of the VM image, or declare them per app, instead of installing by hand.
6. **Onboarding should record the pushed commit's SHA,** not a VM-local one.
7. **`checkWorkflow` and matrix `runs-on`:** accept `${{ matrix.os }}` when the matrix values are literal GitHub-hosted labels.
8. **Release signing:** macOS signing and notarization are still unsolved, so unsigned apps need Gatekeeper workarounds.
9. **`factory validate` vs the service:** validate reports `unsupported-in-v0.1 local skill` for `.factory/skills/conventions` and `verify-getrusty`, but the service applies them fine. The factory session is filing this. Don't delete those folders.

## 7. How the flow works today (cheat sheet)

```
factory request --app getrusty "<title>" (body from file)  → triage drafts a brief (route: direct/brief/spec/program/onboard)
owner: factory accept <KEY>   (own terminal; refuses under CLAUDECODE)
run: spec/build/verify/fix steps on the Lima VM `asf` → PR on the app repo → CI
review: independent review agent → merge (owner/admin)
release (getrusty): push tag `<slug>-v<semver>` → .github/workflows/release.yml builds
  aarch64/x86_64-apple-darwin, x86_64-pc-windows-msvc, x86_64-unknown-linux-gnu, publishes the release
then: factory request to add downloads to public/catalog/apps.json (status beta)
```

- **Hand-over to an existing branch:** push `session/<KEY>`, open a PR from it, then accept. The run starts from the session PR head and reads only the accepted brief.
- **Protected paths** (a run can't change them): `.github/**`, `.factory/**`, `CODEOWNERS`, `.claude/**`, `.mcp.json`. CI and release workflow changes are done by people.
- **Product rules** (getrusty AGENTS.md, checked by `npm test`):
  - Name apps "<app> alternative", never "<app> in Rust".
  - No other apps' logos.
  - Don't use the vendor app-marketplace phrase.
  - Credit open-source projects with their licence.
- **Coordination:** a separate Claude session maintains `~/asf`.
  - Message it before restarting the service.
  - Don't restart while `factory status` shows a live step.
  - Hold merges of asf-gui `.factory` PRs while it says it is deploying.
- **Status:** use `factory status` and `factory status <KEY>`. The DB is Postgres on port 7463, socket under `~/.local/share/asf/pg/run`.

## 8. Next steps (in order)

1. Owner: `factory accept GH-26`.
2. Watch the run → review agent → merge → close PR #8 and session PR #9.
3. Push tag `maccy-alternative-v0.1.0`, then check the four release assets.
4. File the catalogue update request, then close getrusty#3.
5. Request the Explain and Send Screenshots alternative (getrusty#4) through the same flow.
