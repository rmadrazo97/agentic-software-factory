# Agents Rule of Two: A Practical Approach to AI Agent Security

> **Source record**
> - **ID:** S-336
> - **Author / org:** Meta (Meta AI blog; individual authors not named on the page)
> - **Type:** article (company engineering blog)
> - **Date:** 2025-10-31
> - **URL:** https://ai.meta.com/blog/practical-ai-agent-security/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q17, Q28
> - **Content policy:** notes only (copyrighted)

## Summary
Meta turns Willison's lethal trifecta (S-305) and Chromium's "Rule of 2" into a design rule: **until prompt injection can be reliably detected and refused, an agent should have at most two of three properties within one session**: [A] processes untrustworthy inputs, [B] accesses sensitive systems or private data, [C] changes state or communicates externally. If a task needs all three in one session (without starting a fresh context window), the agent must not run autonomously and needs human-in-the-loop approval or another reliable validation. The rule is deterministic and simple enough for design review, and Meta states its limits plainly: it is not sufficient on its own, does not cover other agent threats, and is a supplement to least privilege, not a substitute.

## Detailed notes
**Motivating example: Email-Bot.** A personal agent that reads unread mail, uses inbox context and sends email. A spam email instructs it to collect the inbox and forward it to the attacker. The attack needs [A] spam, [B] inbox, [C] send. Breaking any one leg stops it:
- **[BC]:** only process mail from trusted senders, so the payload never enters the context.
- **[AC]:** no access to sensitive data (e.g. a test environment), so injection has no meaningful impact.
- **[AB]:** only send to trusted recipients, or only after a human validates the draft.

**Three worked designs.**
- *Travel agent assistant [AB]:* searches the web and uses private booking data; controls on [C]: human confirmation for reservations or payments; only visit URLs returned by trusted sources, never URLs the agent constructs.
- *Web-browsing research assistant [AC]:* fills forms and hits arbitrary URLs; controls on [B]: restrictive browser sandbox with no preloaded session data; limit private information beyond the initial prompt.
- *High-velocity internal coder [BC]:* generates and runs code against internal infrastructure with production access and stateful changes; controls on [A]: **author-lineage filtering** of all data entering the context, plus a human-review process to mark false positives and grant data access. Human-in-the-loop is defence in depth, but the goal is to minimise interventions to run at scale.

**Transitions within a session.** A session may move one way between configurations, e.g. start in [AC] browsing the web, then a one-way switch to [B] by disabling communication before touching internal systems. The aim is to break the chain [A] → [B] → [C].

**Limitations.** Not sufficient against other threats (attacker uplift, spam, agent mistakes, hallucinations, excessive privileges) or lower-consequence injection outcomes (misinformation in a response). Compliant designs can still fail (a user blindly confirming a warning). Defence in depth remains necessary.

**Existing solutions and next steps.** Points to Llama Protections: LlamaFirewall (orchestrating protections), Prompt Guard (injection classifier), Code Shield (insecure code), Llama Guard (harmful content); these are detection layers, separate from the rule. Suggests MCP tool calls could declare a Rule of Two configuration so actions succeed, fail or request approval by policy. Admits that background processes, where human approval is disruptive, are hard to fit; Meta will research oversight agents and LlamaFirewall as supervisory checks, while traditional guardrails and human approval remain preferred today.

## Key quotes
1. "Prompt injection is a fundamental, unsolved weakness in all LLMs." (intro)
2. "When this framework is followed, the severity of security risks is deterministically reduced." (intro)
3. "the agent should not be permitted to operate autonomously and at a minimum requires supervision" (Agents Rule of Two)
4. "Using author-lineage to filter all data sources processed within the agent's context window" (High-Velocity Internal Coder)
5. "The Agents Rule of Two is a supplement — and not a substitute — for common security principles such as least-privilege." (Limitations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-305: avoid the trifecta; constrain agents after untrusted input | Same diagnosis, turned into a per-session budget with explicit escalation to human approval when all three are needed | ✅ confirmed and made operational |
| F-003: unattended lanes never self-approve; human review capacity is the limit | Meta's internal coder [BC] aims to minimise human interventions by filtering inputs by author lineage, so humans review only exceptions | ✅ consistent; suggests a way to save review capacity |
| docs/agent-requests: agent-raised items untrusted until a human accepts them | Fits [A] control: content from outside the trusted author set does not enter a privileged run until reviewed | ✅ consistent |

## Relevance to our framework
**Status:** big-company design rule, endorsed by Willison and cited by OWASP LLM01:2026 (S-338) as a floor. The rule itself is **architectural** (capabilities per session); Meta's classifiers are a separate detection layer.
- **(a) Preventing or containing compromise:** make the Rule of Two a **Policy check per run**: each run declares which of [A] untrusted input, [B] private data or secrets, [C] state change or egress it holds, and the service refuses an autonomous [ABC] run. Our default implementing run is [BC] (private repo, pushes a branch); keep it [BC] by applying **author lineage** at intake: only tickets and issues from known requesters (contributor tiers) reach it, and outside text enters only after a human accepts it (agent-requests invariant 1 already does this for agent-raised items).
- **(b) Limiting blast radius:** runs that must read the open web or public issues ([A]) run as [AC] with no private data and no secrets (research or triage run), or as [AB] with egress closed and output going only to a human-reviewed artifact. The **one-way switch** (browse first, then cut egress before touching private code) is cheap to implement in our proxy.
- **(c) Keeping it light for solo and SMB clients:** this is a three-letter label per agent kind in the manifest plus one validation rule; no new component. It also gives clients a plain-language explanation of why some runs need approval.
