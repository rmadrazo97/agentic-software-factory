# GitHub Agentic Workflows (`github/gh-aw`): "Security Architecture" (content sanitization of user-generated text, SafeOutputs) and "GitHub Integrity Filtering" (`min-integrity`, approval labels) + InfoQ on the "GitLost" prompt injection

> **Source record**
> - **ID:** S-318
> - **Author / org:** GitHub (gh-aw documentation, repository `github/gh-aw`); InfoQ news report on research by Noma Security
> - **Type:** platform/repository (docs in repository) (folder: `platforms/`)
> - **Date:** docs as of repository commit 9e874f2 (2026-11-29); InfoQ article 2026-07-23 (per the article)
> - **URL:** https://github.com/github/gh-aw (files read: `docs/src/content/docs/introduction/architecture.mdx`, `docs/src/content/docs/reference/integrity.md`; published under https://github.github.com/gh-aw/) ; https://infoq.com/news/2026/07/gitlost-github-prompt-injection
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 architecture page read in the plan-level trust, component overview, SafeOutputs intro and Content Sanitization sections; integrity page read through configuration, levels and per-item overrides (reaction details skimmed); InfoQ article read through a fetch summary, not in full; the older githubnext.github.io security guide URL returned 404
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (repository is MIT-licensed; InfoQ is copyrighted)
> - **Related records:** S-282 (gh-aw safe outputs for agent-raised issues), S-305 (Willison, lethal trifecta).

## Summary
gh-aw treats the text of issues, PRs and comments as **untrusted input** and handles it at two boundaries. Before the agent runs, an **activation step sanitizes** user-generated content: it neutralizes @mentions and auto-close keywords, turns HTML/XML tags (including hidden HTML comments) into inert text, redacts URLs outside an allowlist, normalizes Unicode, strips control characters and caps size; the agent should read the sanitized text output instead of raw event fields. During the run, **integrity filtering** in the MCP gateway removes GitHub items whose author is below a trust level (by default on public repos, only owners, members and collaborators); a maintainer can promote a specific item with an **approval label** or demote it with a refusal label. Writes are buffered as **SafeOutputs** and applied by separate jobs after deterministic checks, so even a compromised agent cannot write directly. InfoQ's report on Noma Security's "GitLost" shows why: a public issue with hidden instructions led an over-privileged agentic workflow to publish private-repo content in a public comment.

## Detailed notes

### Plan-level trust and SafeOutputs (architecture page)
- A trusted compiler splits a workflow into stages, each with explicit active components, permissions and data handed to the next stage, so external side effects are explicit and vetted.
- The agent can use read-only MCP servers; external writes (e.g. creating a PR) are **buffered as artifacts** and processed by deterministic filters (counts, policy, sanitization of secrets) before a later stage applies them. The agent job runs with read-only permissions; writes run in separate jobs after the agent completes.
- Layers named: compile-time validation, runtime isolation (firewall, API proxy, sandboxed MCP servers), permission separation, network controls, secret redaction, AI threat detection, output sanitization.

### Content sanitization (input boundary)
- "User-generated content is sanitized before being passed to the agent", at the activation stage, applied to issue titles, issue/PR bodies and comments; the result is exposed as a sanitized text output meant for AI consumption.
- Transformations (table in the docs): @mention → code-quoted (no notifications); bot triggers such as `fixes #123` → code-quoted (no automatic linking); XML/HTML tags → parentheses form, which also exposes hidden `<!-- comments -->`; non-HTTPS or non-allowlisted URLs → `(redacted)` (allowlist derived from the workflow's `network:` config, GitHub domains by default; data: and javascript: URLs blocked); Unicode homoglyphs normalized; ANSI/control characters stripped; size capped (0.5 MB, 65k lines).

### Integrity filtering (during the run)
- `tools.github.min-integrity` filters by **trust** (author association and merge status) rather than permissions; the gateway removes items below the threshold before the model sees them and logs each as `DIFC_FILTERED`.
- Levels: `merged` > `approved` (owner/member/collaborator, private-repo items, trusted bots, `trusted-users`) > `unapproved` (contributors, first-time contributors) > `none` (anyone) > `blocked` (listed users, never allowed). Default `approved` for public repos.
- Per-item overrides: `approval-labels` promote an item to approved (suits human-review workflows); `refusal-labels` demote to none, overriding promotions (e.g. hold back security-sensitive items); optional reaction-based endorsement/disapproval by sufficiently trusted users. `allowed-repos` scopes which repositories the policy covers. Some resource types (logs, raw content at explicit SHAs) get baseline `none` integrity.
- Replaces the older `lockdown: true` mode.

### GitLost (InfoQ, from Noma Security)
- A workflow triggered on issue assignment read the issue text and posted a reply; it also had read access to public and private repositories in the organization. Hidden instructions in a public issue made it publish private content in a public comment; per the article, the attacker needed no coding skills, credentials or access.
- Root causes listed: issue content treated as trusted instructions; a guardrail bypassed by a single word ("Additionally"); broad cross-repo read access; ability to disclose publicly; user input not sanitized or isolated from the instruction context. The article does not describe GitHub's fixes.

## Key quotes
- "User-generated content is sanitized before being passed to the agent." (architecture › Content Sanitization)
- "This separation ensures that even a fully compromised agent cannot directly modify repository state." (architecture › Safe Outputs)
- "Items below the configured minimum are removed before the AI engine sees them, so the agent receives a reduced result set." (integrity › How It Works)
- "To exploit this vulnerability, the attacker needed no coding skills, access, or credentials." (InfoQ)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-305 (lethal trifecta): untrusted content + private data + external communication is the dangerous combination | GitLost is a concrete case of exactly that combination (public issue text, private repo read access, public comment) | ✅ confirmed |

## Relevance to our framework
- **(a) Signals entering as requests:** customer text is untrusted input, always. Adopt the two-boundary model: (1) **sanitize at intake** (neutralize mentions and tracker keywords so a customer cannot trigger `Fixes #…` automation, unwrap hidden HTML/comments, redact unknown URLs, normalize Unicode, cap size); (2) **trust-filter at read time** so an agent only reads customer-authored text that a human has promoted, e.g. by an `approved`/triaged label applied at intake (F-008). The approval-label mechanism maps directly onto "a human accepted this request in triage".
- **(b) Dedupe and evidence:** keep the raw quote as *evidence* (quoted, data-marked) separate from the *spec* the agent acts on; the agent reads the triaged spec, not the raw ticket.
- **(c) Trace and close the loop:** customer-facing replies or status changes are writes, so they go through SafeOutputs-style buffered, checked actions; an agent that reads customer text should never also hold broad private-data access and a public channel (GitLost).
- Lightest adoption: one sanitization function at the intake boundary + "agents act only on items carrying the triage-approved label" + write actions via a buffered, capped output step.
