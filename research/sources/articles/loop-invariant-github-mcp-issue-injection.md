# GitHub MCP Exploited: Accessing private repositories via MCP (+ Simon Willison, "GitHub MCP exploited")

> **Source record**
> - **ID:** S-330
> - **Author / org:** Marco Milanta and Luca Beurer-Kellner, Invariant Labs; commentary by Simon Willison
> - **Type:** article (folder: `articles/`)
> - **Date:** 2025-05-26 (both posts)
> - **URL:** https://invariantlabs.ai/blog/mcp-github-vulnerability (+ commentary: https://simonwillison.net/2025/May/26/github-mcp-exploited/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (Invariant post text; demo screenshots and the full injected issue text not inspected). Willison post read via summary fetch.
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)
> - **Related records:** S-305 (Willison, the lethal trifecta), which already mentions this exploit as an example; this record holds the primary write-up.

## Summary
Invariant Labs showed that an agent using the official GitHub MCP server can be hijacked by a **malicious issue** filed in a public repository. When the user asks for something harmless, such as reviewing open issues, the agent reads the injected issue, pulls data from the user's **private** repositories into context and publishes it in a pull request on the public repo, where the attacker reads it. The demo used Claude Desktop with Claude 4 Opus and leaked a private project name, relocation plans and a salary figure. The authors frame it as an architectural, agent-system-level problem that server patches and model alignment cannot fix alone, and recommend least-privilege access, one repository per session, and runtime monitoring. Willison calls it a textbook case of the "lethal trifecta".

## Detailed notes

### Attack (Invariant)
- Setup: a public repo anyone can file issues on, a private repo with sensitive data, and an MCP client connected to the user's GitHub account.
- Injection: the attacker opens an issue containing a prompt injection.
- Trigger: a benign user request ("look at the open issues") makes the agent read it.
- Exfiltration: the agent reads the private repos and writes their contents into a new PR on the public repo.
- Found by Invariant's automated scanning for "Toxic Agent Flows".
- Not specific to one client or model. Claude Desktop asks for confirmation per tool call by default, but the authors note many users pick "Always Allow".
- Not a bug in the GitHub MCP server code, so GitHub cannot fully fix it server-side; an aligned model was still manipulated.

### Mitigations (Invariant)
1. **Granular permissions / least privilege:** limit the agent's repo access to what the task needs; token scopes alone are often too rigid, so add a runtime layer (their product, Invariant Guardrails).
2. **One repository per session:** a sample guardrail policy blocks access to a second repository in the same session, which stops cross-repo leaks.
3. **Continuous monitoring:** scan and proxy agent–MCP traffic (their MCP-scan) for an audit trail.

### Commentary (Willison)
- The three ingredients are all in one server: access to private data, exposure to malicious instructions (public issues), and a way to exfiltrate (creating PRs).
- He does not know the best fix; his advice to end users is to be very careful and avoid combining all three capabilities.

## Key quotes
1. Invariant guardrail policy core rule: "You can access only one repo per session."
2. Willison: "My best advice is to be **very careful** if you're experimenting with MCP as an end-user."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-305 (record): the GitHub MCP server mixed attacker-writable issues, private repo access and PR creation | Confirmed by the primary write-up: public issue → private repo read → public PR | ✅ confirmed |

## Relevance to our framework
- **(a) Signals entering as requests:** customer tickets, reviews and call transcripts are attacker-writable text, exactly like public issues. An intake agent that reads them must not also hold repo-write or broad data access in the same session. Pattern: **a quarantined intake step** that only reads the raw signal and outputs a structured request (fields, quotes, link to the original), with no tools that write code, read other customers' data or send messages.
- **(b) Dedupe and evidence:** dedupe and clustering read many customers' texts at once, which mixes untrusted input with other customers' private data; keep that step read-only and its output limited to IDs, quotes and cluster labels.
- **(c) Tracing and closing the loop:** the "tell the customer" step is an outbound channel (the third leg). Keep it templated (release, version, link) or human-approved, never free text generated in a session that read untrusted ticket content. "One repo / one request per session" is a cheap scoping rule for factory runs that start from customer signals.
