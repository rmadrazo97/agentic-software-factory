# Defeating Prompt Injections by Design (CaMeL)

> **Source record**
> - **ID:** S-335
> - **Author / org:** Edoardo Debenedetti, Ilia Shumailov, Tianqi Fan, Jamie Hayes, Nicholas Carlini, Daniel Fabian, Christoph Kern, Chongyang Shi, Andreas Terzis, Florian Tramèr (Google, Google DeepMind, ETH Zurich)
> - **Type:** paper (arXiv preprint, 125 pages with appendices) + research code repository
> - **Date:** 2025-03-24 (v1); v2 2025-06-24
> - **URL:** https://arxiv.org/abs/2503.18813 (+ code: https://github.com/google-research/camel-prompt-injection)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: main paper read (§1–§11: threat model, design, evaluation summaries, overheads, side channels, discussion); the long appendices (full tables, transcripts) skimmed only; repository README read
> - **Cited in:** —
> - **Agenda:** Q17, Q28
> - **Content policy:** notes only (arXiv lists CC BY 4.0, the PDF carries a Google DeepMind copyright line; notes kept short)

## Summary
CaMeL ("CApabilities for MachinE Learning") is a system layer around an LLM agent that stays secure **even when the underlying model is susceptible to injection**. A privileged LLM sees only the trusted user query and writes a small Python program expressing the task; a quarantined LLM with no tools parses untrusted data into typed values; a custom interpreter runs the program, tracks where every value came from and who may read it (capabilities), and checks security policies before every tool call. It thereby protects both **control flow** (which actions run) and **data flow** (which arguments they get), closing the gap the plain dual-LLM pattern leaves. On the AgentDojo benchmark it solves 77% of tasks with provable security versus 84% undefended, at about 2.8x the tokens. The authors are explicit that prompt injection is not "solved": policies must be written and maintained, side channels remain, and users may suffer approval fatigue.

## Detailed notes
**Why dual LLM is not enough (§2).** Even if the privileged LLM never sees untrusted data, an injection can steer the quarantined LLM to return attacker-chosen *values* (a different file name, the attacker's email address), so the planned "send document to Bob" sends a confidential file to the attacker. Control flow is intact; data flow is hijacked, like SQL injection through parameters.

**Threat model (§3).** Untrusted data sources (emails, documents, tool outputs). The user prompt is assumed trusted, and agent **memory is assumed not compromised**. Explicit non-goals: text-to-text attacks with no data-flow effect (e.g. a misleading summary, phishing links shown to the user), and full autonomy without human input.

**Design (§5).**
- *Quarantined LLM (Q-LLM):* no tools; converts unstructured data to a schema (structured output). It can only signal "not enough information" via a boolean, never free text back to the planner, since that would be an injection channel.
- *Privileged LLM (P-LLM):* writes code from the user query using tool signatures; never sees tool outputs or Q-LLM outputs, only its own code and errors.
- *Capabilities:* metadata on each value: its sources and its allowed readers.
- *Security policies:* Python functions per tool (e.g. send_email only if the recipient may read the data); violations block execution or ask the user.
- *Interpreter:* custom Python subset that builds a data-flow graph and enforces policies.

**Evaluation (§6).** AgentDojo: 77% task success with provable security vs 84% undefended (abstract). With Claude 3.5 Sonnet, 0 successful attacks under CaMeL vs 8 for the next best defence (tool filter); spotlighting and prompt sandwiching are compared as weaker, heuristic baselines. GPT-4o-mini with its built-in instruction hierarchy was still vulnerable to 276 attacks; with CaMeL, none. The "data flow becomes control flow" case study (§6.4) shows isolation alone can still lead to arbitrary code execution, which is why policies and capabilities are needed.

**Overheads (§6.5).** Median task needs 2.82x input and 2.73x output tokens vs native tool calling (spotlighting: about 1.06x input). Interpreter overhead itself is small.

**Limits (§7, §9).** Side channels (indirect dependency leaks, exception-triggered one-bit leaks, timing). Capability systems are costly to build and need the whole tool ecosystem to participate; feasible when the developers control all tools. Policies need writing and upkeep; de-classification decisions risk user fatigue. ROP-like attacks may chain individually allowed steps. "Not a Google product"; the research code "might not be fully secure" (README).

## Key quotes
1. "CaMeL associates, to every value, some metadata (commonly called capabilities ...) to restrict data and control flows" (§1)
2. "while the control flow is protected by the Dual LLM pattern, the data flow can still be manipulated" (§2)
3. "Importantly, CaMeL comes with security guarantees, while all other solutions currently are probabilistic" (§6.3)
4. "No, prompt injection attacks are not fully solved." (§9.3)
5. "CaMeL can and should be used in conjunction with other defenses to deliver defense in depth." (§6.3)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-305 (Willison) points builders to CaMeL as a way to constrain agents after untrusted input | CaMeL is exactly that: planner never sees untrusted data; tool calls checked against capability policies | ✅ confirmed |
| docs/identity: invariants enforced by the service, not by the model | Same philosophy: the interpreter, not the model, decides what is allowed | ✅ consistent |
| (Implicit) a coding agent can run under such a scheme | Evaluated on AgentDojo (workspace, Slack, banking, travel), not on coding agents; authors note capability systems need all tools to participate | ⚠️ not shown for software engineering agents |

## Relevance to our framework
**Status:** strongest published *architectural* defence; research artifact, not a product. The guarantee comes from the interpreter and policies, so it holds when the model is fooled; detection is not used.
- **(a) Preventing or containing compromise:** the idea we can borrow without the interpreter is **provenance-aware tool policies**: tag what a run has read (public issue text, web page, private repo, secrets) and make the service refuse or escalate certain sinks (posting to a public issue, opening a PR in another repo, network egress to a new host) once the run carries untrusted *and* private data. CaMeL shows this is decidable by code, not by the model.
- **(b) Limiting blast radius:** CaMeL's "planner never sees raw untrusted text" maps to our triage → implementation hand-off: the implementing run is planned from the structured work item; untrusted content is read by tool-less helpers that return typed values. Even then, values (file names, URLs, package names) chosen from untrusted text must pass policy checks before use.
- **(c) Keeping it light for solo and SMB clients:** do **not** adopt CaMeL itself (custom interpreter, 2.8x tokens, unmaintained research code, coding agents not evaluated). Adopt its lesson at coarse grain: a few service-side sink rules per run, written once in Policy. Watch for a maintained implementation (see Microsoft's FIDES middleware, S-337).
