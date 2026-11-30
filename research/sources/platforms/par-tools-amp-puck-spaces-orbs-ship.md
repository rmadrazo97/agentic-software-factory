# Amp (ampcode.com) manual: Puck (personal coordinator), Spaces (team chat that starts parallel threads, progress by `Amp-Thread-ID` trailer), Orbs (one cloud machine per thread) and "Shipping Changes" (trunk-based Ship by default, Push to Branch, Custom Ship, Restack)

> **Source record**
> - **ID:** S-597
> - **Author / org:** Amp (ampcode.com)
> - **Type:** platform documentation
> - **Date:** living docs; pages stamped lastModified 2026-11-05 (Shipping), 2026-11-26 (Spaces), 2026-11-30 (Puck)
> - **URL:** https://ampcode.com/manual.md (index) ; https://ampcode.com/docs/markdown/puck ; https://ampcode.com/docs/markdown/spaces ; https://ampcode.com/docs/markdown/orbs ; https://ampcode.com/docs/markdown/orbs/shipping
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: read the manual index, Puck (first half), Spaces (create, work in a Space, track progress start), Shipping (first half) and grepped Orbs for notifications. Runners, cross-client access and the rest of Orbs downloaded but not read closely. Licence: the docs read state none; we treat Amp as a proprietary hosted product.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Amp has grown from a coding agent into a multi-agent workspace with three layers relevant here. **Orbs** give every thread its own cloud machine with the repo (self-hostable via a dispatch program or Helm chart); apps on Mac, iOS, Android, Windows and Linux control orbs and notify you when a thread is ready for your next message. **Puck** is a personal coordinator agent that starts agents, finds threads, tracks the agents it started, sends them instructions and brings results back. **Spaces** are team chats tied to one project and an optional goal: Amp starts a thread per piece of work, each shown as a live card with status and "whether it needs someone", linked Slack channels feed requests in, and a 30-day chart counts threads as **shipped** when their commits (found by an **`Amp-Thread-ID` commit trailer**) reach the default branch or their PR merges. Landing is a per-project **Ship Behavior**: the default **Ship** is trunk-based — the agent commits, rebases, runs the full test suite and **pushes straight to the base branch**, resolving conflicts and retrying — with **Push to Branch** (feature branch + PR URL) and **Custom Ship** (your own prompt, e.g. a merge queue) as alternatives.

## Detailed notes

### Puck
- Opened from the web (Ctrl+/), TUI, mobile and desktop apps; several conversations with their own history; inactive ones grouped after 72 h.
- Example asks: start an agent in a repo to investigate failing CI; find an earlier thread; archive a thread when done; create a project; "Start one agent for each script in this repository, then summarize what they found." Puck "can keep track of the agents it starts, send them more instructions, and bring their results back to you." Slack integration for a personal Puck.

### Spaces
- Fields: name, goal (keeps threads directed), project (or none), Space model (for the chat) and optional locked thread model, sharing, linked Slack channels. CLI: `amp spaces create … --project --goal --shared-with`; `amp -ox --project … --space <id> "<task>"` starts an orb thread in a Space.
- Working: post a request, bug or idea → Amp answers or starts one thread per piece of work as a live card (status, needs someone); open a card to iterate and ship; bring in or remove existing threads; teammates chat and steer in the same Space; Amp notifies thread owners.
- Track progress: 30-day chart; a thread counts as shipped when its commits are on the default branch, its GitHub PR merged, or its Ship archived it; commits are matched by the `Amp-Thread-ID` trailer (not counted if the trailer setting is off).

### Shipping Changes
- Changes pane with a main button (Ship by default) that sends a landing prompt; review files first.
- Default Ship (trunk-based): commit, fetch and rebase onto `origin/main`, run the full test suite, push to the base branch; if the push fails because main moved, rebase, resolve, push again. Substantive conflicts → resolve then check with the user; a failing test is ignored only after confirming it also fails on the base branch.
- Ship Behaviors per project: Ship, Push to Branch (creates a branch, pushes, reports the GitHub PR URL), Custom Ship (your own prompt, e.g. PR template, merge queue, release script, non-GitHub host). Changed by the project creator or a workspace admin.
- Restack: reorganises a large diff or intermediate commits into a cleaner commit set before shipping (rewrites local history only, no push).
- Archive appears after the work lands; research/review threads can be archived without code.

### Orbs (grep only)
- Orbs notify you on ampcode.com and in the apps when a thread is ready for your next message; start at your desk, review elsewhere. Self-hosted orbs via a dispatch program or a Kubernetes Helm chart; workspaces with thread visibility controls and per-user usage quotas (enterprise pages listed in the index).

## Key quotes
1. "Puck can keep track of the agents it starts, send them more instructions, and bring their results back to you." (Puck)
2. "By default, Amp uses trunk-based development." (Shipping Changes)
3. "Amp finds a thread's commits by their `Amp-Thread-ID` trailer" (Spaces, Track progress)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief lists Amp among multi-agent workspaces | Amp has a coordinator (Puck), team Spaces with live thread cards, and per-thread cloud machines (orbs) | ✅ confirmed |
| Values: "We don't let an agent approve, merge or widen its own rights" | Amp's default Ship pushes directly to the base branch after the agent runs tests | ⚠️ opposite default; configurable per project (Push to Branch / Custom Ship) |

## Relevance to our framework
- **(a) Pattern:** *a commit trailer as the session ↔ code link* (thread ID on every commit, so "shipped" is computed from git, not from the tool); *a team space where each request becomes a live card with "needs someone"*; *landing policy as one per-project setting*.
- **(b) Lightest adoption:** the factory already plans trailers (S-324); count "shipped" per item from the forge (merged PR or trailer on the default branch), and keep the landing policy server-side as the gate, so a person's agent can never "Ship" past it. If a client uses Amp, its Custom Ship prompt should push a branch for the factory's PR flow.
- **(c) Values:** trailers serve *the client owns it* (provenance lives in git). Amp's trunk-based default **fails *autonomy inside bounds*** for our purposes (the agent lands its own change); acceptable only where the client's branch protection makes push-to-main impossible — *safe by structure* belongs in the forge, not the Ship prompt.
