# Architecting Security for Agentic Capabilities in Chrome

> **Source record**
> - **ID:** S-345
> - **Author / org:** Nathan Parker, Chrome security team (Google)
> - **Type:** article (folder: `articles/`)
> - **Date:** 2025-12-08
> - **URL:** https://blog.google/security/architecting-security-for-agentic/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (through a fetch tool that summarised it section by section; quotes returned verbatim)
> - **Cited in:** —
> - **Agenda:** Q28
> - **Content policy:** notes only (copyrighted)

## Summary
Google's Chrome security team describes how it isolates a browsing agent (Gemini in Chrome) whose main new threat is indirect prompt injection from pages, iframes and user-generated content. The design mixes deterministic and model-based layers. A separate "User Alignment Critic" model sees only metadata about each proposed action, never page content, and can veto it. "Agent Origin Sets" extend Chrome's Site Isolation to the agent: a trusted gating function decides per task which origins the agent may read and which it may act on, content from other origins is hidden from the model, and data may flow only from read origins to writable ones. Sensitive steps (banking or medical sites, password-manager sign-in, purchases, sending messages) need user confirmation, and the model never sees stored passwords. A prompt-injection classifier, automated red-teaming and a bounty of up to $20,000 for boundary breaches complete it. This is the clearest published blast-radius design for an agent that browses.

## Detailed notes

### Threat model
- Primary new threat for every agentic browser: indirect prompt injection hidden in malicious sites, third-party iframes or user-generated content such as reviews.
- Harms in scope: unwanted financial transactions and exfiltration of sensitive data.
- Approach: layered defence, combining deterministic controls with probabilistic (model-based) ones.

### 1. User Alignment Critic
- A separate Gemini-based model treated as a high-trust component. It runs after the planner proposes an action and checks whether the action serves the user's stated goal; it can veto.
- It is architecturally isolated from untrusted content: it sees only metadata about the proposed action. Rejections go back to the planner; repeated failures return control to the user.
- Credited inspiration: the dual-LLM pattern and CaMeL.

### 2. Agent Origin Sets
- Built on Site Isolation and the same-origin policy. A trusted gating function, not exposed to web content, decides which origins are relevant to the task.
- **Read-only origins:** content the model may consume; iframes from unlisted origins are hidden from the model.
- **Read-writable origins:** where the agent may also click and type.
- Data from read origins may flow only to writable origins, bounding cross-origin leaks. The planner cannot add origins without gating approval (pages the user explicitly shared are allowed).
- Non-web tool calls are also split into read and write.
- Navigation to a new origin is checked by a critic variant; model-generated URLs must match known public URLs.
- Initial rollout tracks only the read-writable set; gating will be tuned to reduce friction.

### 3. User confirmations and transparency
- A work log shows each step; the user can pause, take over or stop.
- Deterministic checks require confirmation before navigating to sensitive sites (banking, medical), before sign-in via Google Password Manager (the model has no direct access to stored passwords), and before purchases, payments, sending messages or other consequential actions.

### 4. Real-time detection
- A prompt-injection classifier checks every page the agent sees, in parallel with planning, and blocks actions driven by content aimed at the model; Safe Browsing and on-device models handle classic scams.

### 5. Red teaming and response
- Automated red-teaming generates malicious sandboxed sites from researcher seeds expanded with LLMs; priority on broad-reach vectors (social media UGC, ads) and lasting harms (transactions, credential leaks). Attack success rates gate each change. Chrome auto-update ships fixes quickly.

### 6. Community
- Vulnerability Reward Program extended to agentic features, up to $20,000 for breaches of the security boundaries.

## Key quotes
1. "The primary new threat facing all agentic browsers is indirect prompt injection." (Threat model)
2. "This component is architected to see only metadata about the proposed action." (User Alignment Critic)
3. "The model does not have direct access to stored passwords." (User confirmations)
4. "will pay up to $20,000 for those that demonstrate breaches in the security boundaries." (Community collaboration)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Runtime README §5: browsers in sandboxes use pinned Playwright images or isolated Playwright MCP profiles (S-276) | Process isolation of the browser is necessary but Chrome adds per-task origin allowlists, read vs write separation and a critic that never sees page content | ⚠️ our design covers the container, not what the agent may read or act on inside the browser |
| Identity README: the sandbox holds no credentials | Chrome keeps passwords out of the model and requires user confirmation for sign-in | ✅ same principle applied to a browser |

## Relevance to our framework
- **(a) Preventing or containing compromise.** For agents that browse (docs lookup, testing a running app, reading issue links), adopt the origin-set idea in its simplest deterministic form: per run, the egress proxy allowlist is the "read" set, and only the app under test (localhost/preview URL) is the "write" set where the agent may submit forms. A separate checker that sees only action metadata, not page text, is a pattern for approving risky tool calls.
- **(b) Limiting blast radius.** Data flows only from read origins to writable origins: in our terms, content fetched from the web may influence code in the sandbox, but never leaves except through the reviewed pull request. Run the browser inside the same per-run sandbox, with no logged-in profiles and no stored passwords, so a browser exploit lands in an empty, short-lived VM.
- **(c) Keeping it light.** We do not need our own critic model or classifier at first: a domain allowlist on the proxy, GET-only for read origins, a fresh browser profile per run and no credentials give most of the deterministic part with existing parts (Playwright, the proxy).
