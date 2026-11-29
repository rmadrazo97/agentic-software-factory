# Why We Built Our Own Background Agent (Ramp Inspect)

> **Source record**
> - **ID:** S-021
> - **Author / org:** Zach Bruggeman, Jason Quense, Rahul Sengottuvelu (Ramp Builders blog)
> - **Type:** article (plus two supplementary sources, below)
> - **Date:** 2026-01-12 (per page metadata)
> - **URL:** https://builders.ramp.com/post/why-we-built-our-background-agent (a JS-rendered page; the text was extracted from the site's published JS bundle)
>   - Supplementary A: Modal case study "How Ramp built a full context background coding agent on Modal", 2026-02-19. https://modal.com/blog/how-ramp-built-a-full-context-background-coding-agent-on-modal
>   - Supplementary B: Ramp launch post "Inspect by Ramp: The Collaborative Coding Agent", Karim Atiyeh, 2026-10-27. https://ramp.com/blog/introducing-inspect
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (main post and both supplements; images not viewed)
> - **Cited in:** landscape/02 §2; landscape/06 (source matrix row "Inspect system infrastructure"); deep-dives/delivery-workflow/git-and-version-history.md (§ visual & telemetry proof); landscape/01 (Ramp mention)
> - **Content policy:** notes only (copyrighted)
> - **Companion record:** `ramp-security-agents-100-vulnerabilities.md` (the separate post behind the "100+ vulnerabilities" claim)

## Summary
Ramp built its own hosted background coding agent, **Inspect**. Each session runs in a Modal Sandbox with a full development environment and is wired into Ramp's observability, feature-flag and CI tools, so the agent can *verify* its own work as a Ramp engineer would. The post is partly a build spec ("paste this link into a coding agent and let it begin building"). It covers three parts: a sandbox layer (Modal images rebuilt every 30 minutes, snapshots, warm pools, OpenCode as the agent), an API layer (Cloudflare Durable Objects and the Agents SDK, multiplayer, GitHub user-token auth), and clients (Slack, web, Chrome extension). Adoption figures across the three sources: about 30% of merged frontend and backend PRs (January 2026), "over half" (February 2026, Modal) and 74% (October 2026, launch post).

## Detailed notes

### Main post (builders.ramp.com, 2026-01-12)
- **Pitch.**
  - Inspect writes code like any agent, but "closes the loop" on verification.
  - Backend: run tests, review telemetry, query feature flags. Frontend: visual verification with screenshots and live previews.
  - Design principle: the agent should be limited only by model intelligence, never by missing context or tools.
- **Environment.**
  - Each session gets a sandboxed VM on Modal with what an engineer has locally (Vite, Postgres, Temporal, etc.).
  - Integrations: Sentry, Datadog, LaunchDarkly, Braintrust, GitHub, Slack, Buildkite.
  - Supports frontier models, MCPs, custom tools and skills.
- **Concurrency and speed.**
  - Sessions are fast to start and "effectively free to run", so there is no rationing of checkouts or worktrees.
  - Users can run several variants of the same prompt or swap models, with no concurrency limit.
  - Session speed should be bounded only by model time-to-first-token; cloning and installing happen beforehand. Voice input was added.
- **Interfaces.** Slack (with screenshots), a Chrome extension for highlighting UI elements, a web UI, PR discussion, and a web-based VS Code. All are synced to one session, and every session is multiplayer.
- **Adoption.** "~30% of all pull requests merged to our frontend and backend repos are written by Inspect", reached within a couple of months with no mandate. Growth came from virality: people saw others working in public channels.
- **Sandbox spec.**
  - An image registry holds one image per repo. Images are rebuilt every 30 minutes (clone, install dependencies, setup and build), so the repo is at most 30 minutes stale.
  - Cloning uses GitHub App installation tokens. The git user.name and email are set at commit time.
  - Sessions start from a snapshot, and another snapshot is taken when the agent finishes so follow-ups can resume.
  - Agent runtime: **OpenCode**, chosen because it is server-first, has a typed SDK and a plugin system, and the agent can read OpenCode's own source to understand its behaviour.
  - Speed tricks:
    - warm the sandbox while the user is still typing;
    - keep warm pools for high-volume repos;
    - allow reads before the git sync finishes, but block edits until it completes (an OpenCode plugin on the `tool.execute.before` event);
    - push as much work as possible into the image build, including running the app and tests once to warm caches.
  - Follow-up prompts sent mid-run are queued. Users can stop the agent mid-run.
  - The agent can spawn and monitor child sessions, for cross-repo research or for splitting a big task into many small PRs.
- **API spec.**
  - One API serves all clients, with synchronized state.
  - Cloudflare Durable Objects give each session its own SQLite database. The Cloudflare Agents SDK handles real-time streaming over hibernating WebSockets.
  - **Multiplayer**: several people in one session, with each prompt attributed to its author.
  - Auth through GitHub, so PRs are opened with the *user's* token, not the app's. That prevents users from approving their own changes ("You do not want to knowingly create a vector for unreviewed code").
  - The sandbox pushes the branch, then the API opens the PR. GitHub webhooks track PR state.
- **Clients.**
  - **Slack**: no special syntax; a fast-model repository classifier (GPT 5.2, no reasoning) with an "unknown" option; status updates through Block Kit; custom emojis.
  - **Web**: hosted VS Code, a streamed desktop with computer use for visual verification, and before/after screenshots appended to PRs. A statistics page tracks merged PRs per session as the key metric, plus a live "humans prompting" count.
  - **Chrome extension**: select UI regions and send the DOM/React tree instead of images (to save tokens). Distributed through MDM force-install.

### Supplement A: Modal case study (2026-02-19)
- Inspect "now writes over half of all merged pull requests at Ramp". Later in the text: "roughly half of all merged pull requests across Ramp's frontend and backend repos are started by Inspect", and over 80% of Inspect itself is written by Inspect.
- Sandbox contents: Postgres, Redis, Temporal, RabbitMQ, OpenCode, a VS Code server, a web terminal, and VNC with Chromium for visual checks.
- 30-minute snapshot builds stored as filesystem diffs. Sessions start working on a prompt within a few seconds. Scales to hundreds of concurrent sessions.
- Quote from Ramp's Head of Applied AI: builders get "effectively hundreds of computers".

### Supplement B: Launch post (2026-10-27)
- Inspect opens to outside teams in early access. Entry points: Slack, GitHub, Linear, web, mobile.
- Every session is multiplayer.
- "In the past month, 99% of our engineering, design, and product teams used Inspect, and Inspect now accounts for 74% of merged PRs." Builders ship "6x as much code per person" as a year earlier.
- Model choice goes through Ramp Router. The bottleneck is now human judgment about what to build and ship.

## Key quotes
1. Main post, intro: "closes the loop on verifying its work by having all the context and tools needed to prove it, as a Ramp engineer would."
2. Main post, intro: "~30% of all pull requests merged to our frontend and backend repos are written by Inspect."
3. Main post, Sandbox: "We build these images every 30 minutes"
4. Main post, API: "You do not want to knowingly create a vector for unreviewed code to go into the codebase."
5. Launch post: "Inspect now accounts for 74% of merged PRs."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Isolated Modal Sandboxes (landscape/02 §2) | Each session runs in its own Modal Sandbox / "sandboxed VM on Modal" | ✅ confirmed |
| Sandboxes "using gVisor microVMs" (landscape/02 §2; landscape/06) | gVisor is not mentioned in the Ramp post, the Modal case study or the launch post | ❌ not in source (may be true of Modal's platform in general; not verified here) |
| Per-repository images rebuilt automatically every 30 minutes | Image registry with one image per repo, rebuilt every 30 minutes, then snapshotted | ✅ confirmed |
| "Direct Cloudflare integration for resolving test routes" | Cloudflare is used for the **API/control plane** (Durable Objects with per-session SQLite, Agents SDK streaming). Nothing about test routes. | ⚠️ differs: the role is mis-stated |
| Closed self-verification loop: tests, Sentry and Datadog, feature-flag toggling, UI screenshots | Runs tests, reviews telemetry (Sentry, Datadog), **queries** feature flags (LaunchDarkly), visual verification with screenshots and live previews | ✅ confirmed (the source says "query" feature flags, not "toggle") |
| From 30% to over 50% of merged frontend and backend PRs created by agents | ~30% (Jan 2026) in this post; "over half" / "roughly half" (Feb 2026, Modal); 74% of merged PRs (Oct 2026 launch post) | ✅ confirmed, but outdated: the latest figure is 74% |
| Autonomous bulk remediation of 100+ vulnerabilities incl. critical IDOR | Not in this post; see companion record (it says "nearly 100", and the pipeline is not Inspect itself) | ⚠️ see `ramp-security-agents-100-vulnerabilities.md` |
| PRs attach visual artifacts (Playwright screenshots, recordings) so reviewers need not clone (git-and-version-history §2) | Before/after screenshots appended to PR descriptions; streamed desktop. Playwright is not named. | ✅ mostly confirmed (tool name not in source) |

## Relevance to our framework
- **Execution / sandbox plane:** a reference design for fast hosted sessions: 30-minute image rebuilds, snapshot restore, warm pools, read-before-sync with an edit gate, and snapshot on finish for follow-ups.
- **Verification plane:** "verification by having the tools a human has" (telemetry, flags, browser) is the core differentiator. This supports giving agents read access to observability.
- **Control / interaction plane:** one API with per-session state (Durable Objects), multiplayer sessions with per-prompt attribution, and many clients. The repo classifier for Slack routing is a small but useful pattern.
- **Governance:** opening PRs with the *user's* token so authors cannot self-approve. Merged-PR-per-session is the north-star metric.
- **Agent recursion:** the agent may spawn and monitor child sessions.
- **Update needed in our docs:** the adoption figure is now 74% (October 2026), and gVisor and the Cloudflare "test routes" claim should be removed or sourced elsewhere.
