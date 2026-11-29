# Agent Trace: an open specification for AI code attribution (v0.1.0 RFC) + Cognition "Agent Trace" post + Thoughtworks Technology Radar blip

> **Source record**
> - **ID:** S-325
> - **Author / org:** Cursor (spec proposer), with supporters including Cognition, Cloudflare, Vercel, git-ai, Google Jules, Amp, OpenCode, Cline; Cognition team (blog); Thoughtworks (Radar)
> - **Type:** platform/repository (specification) + article (vendor blog) + article (Radar blip)
> - **Date:** spec v0.1.0, status RFC, dated January 2026; Cognition post 2026-01-29; Radar blip published 2026-04-15 (ring: Assess)
> - **URL:** https://agent-trace.dev/ (spec; repo https://github.com/cursor/agent-trace) ; https://cognition.com/blog/agent-trace ; https://www.thoughtworks.com/radar/platforms/agent-trace
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: spec page at agent-trace.dev, Cognition post and Radar blip read via fetch summaries. The GitHub repo page and its raw README could not be fetched (404 on the paths tried), so the reference implementation code (`trace-store.ts`, `trace-hook.ts`) was not read.
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** spec is CC BY 4.0 (notes and short excerpts here); Cognition and Thoughtworks pages notes only (copyrighted)

## Summary
Agent Trace is a vendor-neutral JSON format that links **line ranges at a given commit** to the **conversation** (by URL) and **contributor** (human, ai, mixed, unknown, plus optional model ID) that produced them. It answers the AI-era version of "why does this code exist?": `git blame` gives the revision, the revision's trace record gives the conversation URL. It deliberately leaves storage open (files, git notes, a database) and keeps the conversation content itself out of the trace, which Cognition notes also keeps PII out of the trace store. Thoughtworks rates it "Assess" with early adoption (Cline, OpenCode, git-ai).

## Detailed notes

### Spec (v0.1.0, RFC)
- **Goals:** interoperability, file- and line-level granularity (with model), extensibility (vendor metadata under reverse-domain keys such as `dev.cursor`), human readability.
- **Trace record:** required `version`, `id` (UUID), `timestamp` (RFC 3339), `files[]`; optional `vcs` {`type`: git | jj | hg | svn, `revision`: commit SHA / jj change ID / hg changeset}, `tool` {name, version}, `metadata`.
- **File entry:** `path` + `conversations[]`. **Conversation:** `ranges[]` (required), optional `url` to look up the conversation, `contributor`, and `related[]` ({type, url}, e.g. a session or prompt). **Range:** `start_line`, `end_line`, optional `content_hash` (to follow moved code) and per-range `contributor` override (for agent hand-offs). **Contributor:** `type` (human/ai/mixed/unknown), optional `model_id` in `provider/model` form.
- **Lookup procedure:** line numbers refer to the recorded revision; to attribute a current line, blame to find the last revision that touched it, then find that revision's trace and the matching range.
- **Storage:** intentionally unspecified (local files, git notes, database…). Reference implementation has a store and a hook that captures changes automatically, written as an example for Cursor or Claude Code.
- **Non-goals:** legal ownership/copyright, training-data provenance, judging quality, any required UI. Open questions: rebases and merge commits; code written by scripts.

### Cognition blog (2026-01-29)
- Argues git recorded only line changes because commits were costly; now "the new precious resource is context." Agents that can pull traced context on demand should waste less time re-deriving past work.
- Each change is attributed to a conversation and line ranges; each agent exposes a conversation URL and the trace links to it, so long or multimodal context stays outside the trace and sensitive data stays out of the trace store.
- Shows prototype (mock-data) views: file viewer split by AI/human, PR-level breakdowns, review UIs with development context. No concrete Devin implementation details.

### Thoughtworks Radar (April 2026, Assess)
- Early interest from teams needing traceability for AI-generated changes; early signals of adoption from Cline and OpenCode and implementations such as Git AI. Recommends teams adopting coding agents evaluate tools that implement it. The blip is not on the current Radar edition.

## Key quotes
- Spec: "Agent Trace is an open specification for tracking AI-generated code."
- Spec: "Agent Trace is a data specification, not a product."
- Cognition: "the new precious resource is context."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-005 (via S-057): the git SHA is a "truth" | Agent Trace anchors every record to a VCS revision and treats the conversation as the explanation layer on top | ✅ consistent |

## Relevance to our framework
- **(a) Signals entering as requests:** not covered; the spec stops at the agent conversation. A conversation's `related[]` list could carry the tracker item URL (type e.g. `issue`), which is the hop to the customer request.
- **(b) Dedupe and evidence:** "link, don't copy" — the trace holds URLs, not transcripts — is the right rule for customer evidence too (no PII in git).
- **(c) Trace and close the loop:** heavier than commit trailers (line-level JSON, still RFC, storage undecided). Treat it as an **optional upgrade path**: start with per-commit trailers (S-321, S-324), and if a client needs line-level AI attribution, write Agent Trace records into git notes from the agent's commit hook. Watch rebases/squash merges, which the spec has not solved.
