# How Microsoft defends against indirect prompt injection attacks (+ FIDES information-flow control in Microsoft Agent Framework)

> **Source record**
> - **ID:** S-337
> - **Author / org:** Andrew Paverd (Microsoft Security Response Center); Eduard van Valkenburg and Shruti Tople (Microsoft, Agent Framework / Azure Research); FIDES paper by Manuel Costa, Boris Köpf, Aashish Kolluri, Andrew Paverd, Mark Russinovich, Ahmed Salem, Shruti Tople, Lukas Wutschitz, Santiago Zanella-Béguelin
> - **Type:** article (MSRC blog) + article (Agent Framework dev blog); paper abstract only
> - **Date:** 2025-07-29 (MSRC); 2026-05-20 (Agent Framework FIDES post); 2025-05-29 (FIDES paper v1)
> - **URL:** https://www.microsoft.com/en-us/msrc/blog/2025/07/how-microsoft-defends-against-indirect-prompt-injection-attacks (+ https://devblogs.microsoft.com/agent-framework/fides/ ; paper https://arxiv.org/abs/2505.23643)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both blog posts read in full; FIDES paper read at abstract level only (not the formal model or evaluation)
> - **Cited in:** —
> - **Agenda:** Q17, Q28
> - **Content policy:** notes only (copyrighted)

## Summary
Microsoft's security response team describes its defence-in-depth against indirect prompt injection in three layers: **prevent** the injection (hardened system prompts, **Spotlighting**), **detect** it (**Prompt Shields** classifier, surfaced in Defender for Cloud), and **prevent the impact** (fine-grained data permissions, deterministic blocking of exfiltration channels such as markdown images, and human consent for risky actions). It labels each layer **probabilistic or deterministic**, prefers deterministic defences, and states that its approach does not rely on blocking all injections. The research line it points to, **FIDES**, became an opt-in, experimental middleware in Microsoft Agent Framework (May 2026): trust and confidentiality labels on content, propagated across tool calls and checked deterministically before each tool call, with a tool-less quarantined LLM for untrusted text. Its worked example is a **GitHub issue-triage agent**, almost exactly our intake case.

## Detailed notes
### MSRC post (July 2025)
- **Definition:** an attacker places instructions in content the LLM processes (web pages, emails, shared documents, tool outputs; even a plain text file). Counted as a vulnerability only if it causes a security impact (Microsoft's AI bug bar). Impacts: data exfiltration (markdown/HTML images with data in the URL, clickable links, tool calls such as writing to public repos, covert channels via observable tool behaviour) and unintended actions (phishing from the user's account, command execution with the user's privileges).
- **Layer 1, prevent (probabilistic):** system prompts; **Spotlighting**, three modes: *delimiting* (randomised delimiters around untrusted text), *datamarking* (special token interleaved through the text), *encoding* (e.g. base64, ROT13). Trade-offs among ease, effectiveness and task quality.
- **Layer 2, detect (probabilistic):** **Prompt Shields**, a multilingual classifier in Azure AI Content Safety; the app must block or act on a hit; alerts flow to Defender XDR for correlation.
- **Layer 3, prevent impact:** data governance via fine-grained permissions (e.g. Purview sensitivity labels and DLP stop Copilot summarising labelled files); **deterministic blocking** of exfiltration techniques (after Rehberger's markdown-image report, the technique itself was blocked, along with certain untrusted links); **human-in-the-loop** consent where risk cannot be otherwise mitigated (Copilot in Outlook drafts, the user sends).
- **Research:** TaskTracker (detects task drift from internal activations); LLMail-Inject public challenge (over 800 participants, open dataset of over 370,000 prompts); the design-patterns paper (S-334); FIDES (information-flow control, deterministic in specific scenarios).

### Agent Framework FIDES post (May 2026)
- **Problem framing:** most production agents defend with a defensive system prompt or a hand-written allowlist; neither is deterministic.
- **Mechanism:** every content item may carry a `security_label` with *integrity* (`trusted`/`untrusted`) and *confidentiality* (`public`/`private`/`user_identity`). `LabelTrackingFunctionMiddleware` propagates labels: a tool's output takes the most restrictive combination of its inputs. Tools declare constraints (e.g. `write_file` with `accepts_untrusted=False`; `post_comment` with `max_allowed_confidentiality="public"`); `PolicyEnforcementFunctionMiddleware` checks every call before it runs; `approval_on_violation=True` turns a block into a human approval request.
- **Variable hiding:** `store_untrusted_content` replaces untrusted text with a `var_<id>` reference; `quarantined_llm` processes it with a separate, tool-less client; output stays labelled untrusted. Single-turn only in this release.
- **Worked example:** issue-triage agent with `read_issue`, `post_comment`, `read_file`, `write_file`. A malicious issue says to read `.env` and post it. `read_issue` → untrusted/public; `read_file(".env")` → private, tainting the context; `post_comment` blocked (sink accepts only public); `write_file` refused while context is untrusted. One fence covers injection (integrity) and exfiltration (confidentiality) without detecting the attack.
- **Status and limits:** experimental, in `agent-framework-core` 1.3.0+ under `agent_framework.security`; opt-in; per-tool-call overhead; labels opt-in per data source (unlabelled tools default to trusted and public, a stated gap); most-restrictive-wins can be conservative; approval prompts are coarse.

### FIDES paper (abstract only)
"Securing AI Agents with Information-Flow Control": a formal model of agent planners, characterises what dynamic taint-tracking can enforce, and presents Fides, a planner that tracks confidentiality and integrity labels, deterministically enforces policies and adds primitives for selectively hiding information; evaluated in AgentDojo.

## Key quotes
1. "deterministic defenses are preferable thanks to the “hard guarantees” they provide" (MSRC, How does Microsoft defend)
2. "Microsoft’s approach therefore does not rely on our ability to block all prompt injections." (MSRC, Preventing the impact)
3. "In delimiting mode, a specific randomized text delimiter is added before and after the untrusted input." (MSRC, Spotlighting)
4. "The model is still in charge of deciding what to do, but the framework is in charge of deciding what is allowed to happen." (FIDES post)
5. "FIDES is opt-in and adds per-tool-call middleware overhead." (FIDES post, When to use FIDES)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-305: vendors fixed past exploits by closing the exfiltration vector | MSRC: deterministic blocking of markdown-image exfiltration and untrusted links after Rehberger's report | ✅ confirmed |
| docs/identity: least-privilege credentials per run | MSRC: fine-grained permissions are a deterministic impact control because injection runs with the user's permissions | ✅ consistent |
| docs/agent-requests: agent-raised and outside text untrusted | FIDES makes "untrusted" a machine-checked label that blocks writes and public posts | ✅ consistent; shows a code-level enforcement |

## Relevance to our framework
**Status:** a large vendor's production practice (MSRC) plus a shipped, experimental middleware (FIDES in Agent Framework; its licence was not checked for this record). The post is unusually clear about which layers are **architectural (deterministic)**: permissions, blocked exfiltration channels, IFC; and which are **detection (probabilistic)**: system prompts, spotlighting, Prompt Shields, TaskTracker.
- **(a) Preventing or containing compromise:** adopt **spotlighting (delimiting)** at every door as a cheap probabilistic layer: wrap ticket, chat, issue, web and repo-doc text in random delimiters with an instruction not to follow it. Do not count on it. Adopt the FIDES *rule shape* as service-side sink rules: once a run has read untrusted content, it may not write outside its branch or post publicly; once it has read private data, public sinks are blocked.
- **(b) Limiting blast radius:** close exfiltration channels deterministically: our egress proxy already does this for network; also make sure rendered outputs (PR descriptions, comments, chat replies) do not auto-load remote images or links from agent text.
- **(c) Keeping it light for solo and SMB clients:** no new service: spotlighting is a prompt-assembly convention in the harness; sink rules are a few Policy fields enforced where tools already run. Watch FIDES as the first maintained IFC implementation; revisit when it leaves experimental.
