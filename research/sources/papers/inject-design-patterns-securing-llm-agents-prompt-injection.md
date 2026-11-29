# Design Patterns for Securing LLM Agents against Prompt Injections

> **Source record**
> - **ID:** S-334
> - **Author / org:** Luca Beurer-Kellner, Beat Buesser, Ana-Maria Creţu, Edoardo Debenedetti, Daniel Dobos, Daniel Fabian, Marc Fischer, David Froelicher, Kathrin Grosse, Daniel Naeff, Ezinwanne Ozoani, Andrew Paverd, Florian Tramèr, Václav Volhejn (Invariant Labs, IBM, EPFL, ETH Zurich, Swisscom, Google, Microsoft, ETH AI Center, AppliedAI Institute for Europe, Kyutai)
> - **Type:** paper (arXiv preprint, 32 pages)
> - **Date:** 2025-06-10 (v1); v3 2025-06-27
> - **URL:** https://arxiv.org/abs/2506.08837
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (PDF v3: patterns, all ten case studies skimmed, software-engineering case study and Appendix A read closely)
> - **Cited in:** —
> - **Agenda:** Q17, Q28
> - **Content policy:** notes only (paper is CC BY 4.0, but notes are kept short)

## Summary
A cross-industry group (including Google, Microsoft and IBM authors) argues that **general-purpose agents cannot be made reliably safe against prompt injection with current models**, so builders should accept intentional limits on what an agent can do. It proposes six composable design patterns that keep untrusted data away from the agent's control flow, all following one rule: once an agent has ingested untrusted input, it must be impossible for that input to trigger consequential actions. It contrasts these system-level patterns with detection (heuristic, "raise the bar" only) and with user confirmation (fatigue, stealthy attacks). Ten case studies, including a **software engineering agent**, show which patterns fit which applications. This is the paper Willison cites in S-305.

## Detailed notes
**Defence taxonomy (§2).**
- *LLM-level* (prompting, adversarial training): some protection, no guarantees.
- *User-level* (confirmation): theoretically effective but hurts automation; tired or overloaded reviewers approve unsafe actions.
- *System-level:* the most promising path. Two kinds: input/output **detection** (classifiers, other LLMs) which raises the bar but "remains fundamentally heuristic"; and **isolation** that constrains capabilities when handling untrusted input (simplest: the agent commits to the tool set a task needs and the controller disables the rest).

**Guiding principle (§3).** Restricted agents must not be able to invoke tools that break integrity or confidentiality, and their *outputs* must not create downstream risk (e.g. exfiltration via embedded links, or manipulating future agent behaviour).

**The six patterns (§3.1).**
1. **Action-selector:** the LLM only maps a request to one of a fixed list of actions (possibly templated); no tool output ever comes back to it. Immune to injection from tool data.
2. **Plan-then-execute:** the agent fixes its list of tool calls *before* seeing untrusted data; tool outputs cannot change which actions run ("control flow integrity"). Injection can still alter the *arguments* (e.g. the body of an email).
3. **LLM map-reduce:** one isolated sub-agent per untrusted item (map), each unable to call harmful tools; outputs pass through a non-LLM reduce or are constrained (e.g. regex: must be a number or boolean) before an LLM reduce. A bad document can only affect its own item.
4. **Dual LLM** (Willison 2023): a privileged LLM plans and uses tools but never sees untrusted data; a quarantined LLM processes untrusted text with no tools; its results are stored as symbolic variables (`$VAR`) that the privileged LLM handles by reference; a non-LLM orchestrator dereferences them at call time.
5. **Code-then-execute:** the agent writes a program that calls tools and spawns unprivileged LLMs on untrusted text (instantiated by CaMeL, S-335). Still cannot stop injection from changing data values.
6. **Context-minimization:** remove the user's (possibly injected) prompt from context once it has been turned into a query, before generating the reply.

**Software engineering agent case study (§4.10).** A coding assistant that reads online docs, installs packages, writes and pushes commits. Threat: any remote documentation or third-party code can hijack it to write insecure code, import malicious packages, or exfiltrate data through commits or web requests. Designs:
- *Base agent + user confirmation:* burdensome, and stealthy routes defeat it (e.g. add an import and let the user install the package when the build fails; put the malicious web request inside the code).
- *Action-sandboxing:* only allow trusted sources of docs or code during sensitive actions; secure, but usefulness drops.
- *Dual LLM with strict data formatting:* the coding agent sees untrusted docs or code only as a strictly formatted API description produced by a quarantined LLM (e.g. method names capped at 30 characters); injections would have to survive the formatting.

Other case studies relevant to us: OS assistant (plan-then-execute fails because innocuous commands like `find` and `mv` can be recombined; dual LLM / map-reduce is better), SQL agent (sandbox the Python interpreter with only necessary connections; code-then-execute so DB rows never reach the LLM), email and calendar assistant (confirmation helps the user's own actions but misses covert exfiltration via non-printing characters).

**Appendix A, best practices every agent should have regardless of pattern:** action sandboxing (least privilege per action; replace general shell commands with narrow agent-specific tools, e.g. a sanitised file search instead of `find`, which can execute code); strict output formatting (JSON, constrained decoding); user permissions (agent's access at most the user's, reduced further); user confirmation (with attention to fatigue); data and action attribution.

**Recommendations (§5).** (1) Prefer application-specific agents that follow secure patterns and define clear trust boundaries. (2) Combine patterns; no single one fits all threat models.

## Key quotes
1. "once an LLM agent has ingested untrusted input, it must be constrained so that it is impossible for that input to trigger any consequential actions" (§3)
2. "we believe it is unlikely that general-purpose agents can provide meaningful and reliable safety guarantees" (§3)
3. "these defenses remain fundamentally heuristic and cannot guarantee prevention of all attacks" (§2, on detection systems)
4. "There are a multitude of stealthy ways of introducing malicious behavior that would be hard for the end-user to detect." (§4.10.3)
5. "Use a combination of design patterns to achieve robust security; no single pattern is likely to suffice across all threat models or use cases." (§5)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-305 (Willison) cites this paper's "six patterns" and its core rule | Six patterns and the quoted rule are both in §3 | ✅ confirmed |
| F-003 / factory-as-code: human approval tiers are a main safety control | Confirmation is called theoretically effective but undermined by fatigue and stealthy attacks; must be combined with system-level patterns | ⚠️ approvals are necessary but not sufficient; pair with isolation |
| docs/agent-requests: agent-raised items are untrusted | Consistent: anything an agent produced after reading untrusted data should be treated as possibly injected | ✅ consistent |

## Relevance to our framework
**Status:** the most-cited design reference for architectural prompt-injection defence; written by people from Google, Microsoft, IBM, ETH and Invariant. All six patterns are **architectural** (they hold if the model is fooled); detection is explicitly classed as heuristic.
- **(a) Preventing or containing compromise:** for intake (Q17), use **plan-then-execute at the door**: the triage step turns a chat message, ticket or issue into a structured work item (fixed fields, length caps) *before* any privileged run starts, and the implementing run receives the structured item, not the raw text (a light form of the dual-LLM / strict-formatting pattern from §4.10). For web and doc reading during a run, prefer a tool-less reader whose output is constrained (summaries with length caps, or typed answers) rather than pasting pages into the main context.
- **(b) Limiting blast radius:** map-reduce maps directly to our sub-agents: one isolated reader per untrusted item (issue, page, dependency changelog), no tools, constrained output. A poisoned item then affects only its own result. Replace broad shell tools with narrow ones where a step does not need a shell.
- **(c) Keeping it light for solo and SMB clients:** these are prompt-and-orchestration patterns, not new infrastructure. The lightest two to adopt are "commit to a tool set per step" (already expressible as per-agent tool ceilings in our Policy) and "structured hand-off from triage to implementation".
