# The lethal trifecta for AI agents: private data, untrusted content, and external communication

> **Source record**
> - **ID:** S-305
> - **Author / org:** Simon Willison (simonwillison.net)
> - **Type:** article (blog post)
> - **Date:** 2025-06-16
> - **URL:** https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (linked posts and papers not followed)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (copyrighted)

## Summary
Willison names the combination of three agent capabilities that lets an attacker steal data: **access to private data**, **exposure to untrusted content**, and **the ability to communicate externally**. Because LLMs follow instructions found anywhere in their context and cannot reliably tell the operator's instructions from an attacker's, any agent with all three can be tricked into reading private data and sending it out. He lists many production exploits, argues that MCP makes the risk easy to assemble by mixing tools from different sources, and says vendor "guardrails" that catch 95% of attacks are a failing grade. For users mixing tools, the only safe option is to **avoid the combination**; for builders, constrain the agent so that once it has ingested untrusted input it cannot take consequential actions. This is the "confused deputy" risk an OBO-credentialed factory agent faces.

## Detailed notes
- **The three legs:** private data (often the point of the tools); untrusted content (any channel where attacker-controlled text or images reach the model); external communication usable for exfiltration.
- **Root cause:** LLMs follow instructions in content; everything is concatenated into one token sequence; models are non-deterministic, so prompt-level defences ("don't obey instructions in documents") give no guarantee.
- **Track record:** recent exploits against Microsoft 365 Copilot, GitHub's official MCP server and GitLab Duo; earlier ones against ChatGPT, ChatGPT Plugins, Bard, Amazon Q, NotebookLM, GitHub Copilot Chat, Slack, Grok, Claude iOS app, ChatGPT Operator and others. Vendors usually fixed them by **closing the exfiltration vector**.
- **Why MCP worsens it:** users combine tools from different sources; many tools read private data, many expose untrusted content (often the same tool), and exfiltration paths are nearly unlimited (any HTTP request, image load or clickable link). Email access alone is a perfect untrusted-content source.
- **GitHub MCP example:** one MCP server mixed all three: it read public issues (attacker-writable), accessed private repos, and could create pull requests that leak the data.
- **Guardrails:** "we still don't know how to 100% reliably prevent this"; detection products claiming ~95% are a failing grade in security terms.
- **Mitigations for builders:** points to the "Design Patterns for Securing LLM Agents against Prompt Injections" paper (six patterns; core rule: once untrusted input is ingested, the agent must be unable to trigger consequential actions) and Google DeepMind's CaMeL. For end users: avoid the trifecta entirely.
- **Terminology:** prompt injection (mixing trusted and untrusted content, like SQL injection) is distinct from jailbreaking.

## Key quotes
1. "If your agent combines these three features, an attacker can easily trick it into accessing your private data and sending it to that attacker." (intro)
2. "LLMs are unable to reliably distinguish the importance of instructions based on where they came from." (The problem is that LLMs follow instructions in content)
3. "in web application security 95% is very much a failing grade." (Guardrails won't protect you)
4. "once an LLM agent has ingested untrusted input, it must be constrained so that it is impossible for that input to trigger any consequential actions." (quoting the Design Patterns paper)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-011 / docs/runtime: sandboxes with egress control ("no egress unless declared", F-001 principle 7) | Closing the external-communication leg is exactly how vendors fixed past exploits | ✅ supports; egress control is the most reliable leg to cut |
| Factory agents read issues/PRs (lane B, agent-requests) and hold repo credentials | The GitHub MCP exploit combined attacker-writable issues, private repo access and PR creation | ⚠️ our design has all three legs by default; needs an explicit rule |

## Relevance to our framework
**Status:** expert framing, widely cited; not a standard. It explains *why* OBO credentials are dangerous for agents: the agent is a deputy that can be confused by any content it reads.
- **(a) Agent identity and attribution:** attribution alone does not prevent harm; but tagging each run with which legs it holds (private data, untrusted input, egress) makes trifecta runs visible in audit.
- **(b) Short-lived, scoped credentials:** scope credentials per run so a run that reads untrusted content (public issues, web pages, email) does not also hold credentials to private repos *and* an egress path; split such work into separate runs with separate tokens.
- **(c) OBO and consent:** user consent does not cover injected instructions; high-impact actions after untrusted input should require a fresh human approval or be blocked by policy (cf. the "deny external calls after sensitive data was accessed" session rule in S-303 and history-aware rules in S-304).
- **(d) Agent-to-agent trust:** treat outputs of other agents and tools as untrusted content; a sub-agent that read untrusted text must not be able to trigger the parent's consequential actions.
- **(e) Secrets out of model context:** never place secrets in context (they become exfiltratable), and enforce egress allowlists at the sandbox (F-011), because model-level guardrails are not reliable.
