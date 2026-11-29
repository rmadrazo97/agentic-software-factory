# Gemini CLI (status after the move to Antigravity CLI)

> **Source record**
> - **ID:** S-101
> - **Author / org:** Google (GitHub org `google-gemini`)
> - **Type:** platform/repository (open-source repo)
> - **Date:** unknown (living repo; npm `@google/gemini-cli` 0.71.1 published 2026-11-24)
> - **URL:** https://github.com/google-gemini/gemini-cli ; docs https://geminicli.com/docs/. Read: repo `README.md` (full); GitHub repo page; npm registry metadata.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README only; the linked transition post (developers.googleblog.com), extensions, headless and configuration docs were not read.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only

## Summary
Gemini CLI is Google's Apache-2.0 terminal agent and the upstream that Qwen Code and other forks came from. Its README now carries a status banner: the tool is aimed at organisations with **Gemini Code Assist Standard/Enterprise** or **Code Assist for GitHub** on Google Cloud (plus legacy paid API/Vertex keys); free individual access and Google AI Pro/Ultra moved to the separate **Antigravity CLI** on 18 June 2026; and it is "not optimized for Gemini 4+" and should not be used for model benchmarks. It still has headless mode, MCP, extensions and custom commands, and a weekly release train, but only Gemini models appear in its docs. For a vendor-neutral base it is a poor choice today; its value is as the Apache-2.0 ancestor of a fork ecosystem.

## Detailed notes

### Repository and maturity
- GitHub page (2026-11-29): about 109.4k stars, 15.0k forks. Licence Apache-2.0.
- Release cadence (README): nightly daily at 00:00 UTC; preview weekly (Tuesdays 23:59 UTC); stable weekly (Tuesdays 20:00 UTC, promoting the previous preview). npm `@google/gemini-cli`: 821 versions since 2025-06-25.

### Status banner (README, "Read before installing")
- Enterprise Code Assist only; no free tier or Google AI plans (moved to Antigravity CLI `agy` on 18 June 2026); not tuned for the Gemini 4 series; don't benchmark with it. The README's tool guide points interactive multi-agent coding to Antigravity CLI and lists a separate stateless "Gemini API CLI" for scripts and other agents.

### Headless, extension and provider features
- Non-interactive: `gemini -p "…"`, `--output-format json` and `--output-format stream-json` (newline-delimited events).
- MCP servers configured in `~/.gemini/settings.json`; custom extensions and custom slash commands; `GEMINI.md` context files; checkpointing (save and resume); token caching.
- Auth: Google sign-in (OAuth), Gemini API key, or Vertex AI. Only Gemini models are referenced; no multi-provider support was found in the README.
- No server/daemon or multi-user session sharing is described in the README.

## Key quotes
1. "Free individual access and Google AI Pro / Ultra (Google One) moved to Antigravity CLI on June 18, 2026" (README status banner)
2. "Not optimized for Gemini 4+" (README status banner)
3. "Gemini CLI (`gemini`) is an open-source terminal agent maintained for enterprise Gemini Code Assist workflows on Google Cloud." (README)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none) | New topic: Gemini CLI is not mentioned in our docs | — new topic |

## Relevance to our framework
- **Company size:** only clients already standardised on Google Cloud with Gemini Code Assist licences (mostly SMBs).
- **Build vs reuse:** headless mode, MCP and extensions would cover a thin layer, but the product is being repositioned and Google's active investment has moved to Antigravity CLI.
- **License and neutrality:** Apache-2.0 code, but Gemini-only in practice; low neutrality.
- **Integration pattern:** do not use as our base. If a Google-standardised client needs it, treat it as one more headless harness adapter (`gemini -p --output-format stream-json`). Forks such as Qwen Code (S-100) show the code base can be taken in a multi-provider direction, but that means maintaining a fork.
