# Octoverse 2025: "A new developer joins GitHub every second as AI leads TypeScript to #1" + "Why AI is pushing developers toward typed languages"

> **Source record**
> - **ID:** S-376
> - **Author / org:** GitHub (Octoverse team) · Cassidy Williams, GitHub (follow-up post)
> - **Type:** article (annual data report + blog post)
> - **Date:** Octoverse 2025 published 2025-10-28 (page notes an update 2026-02-28; data year 2024-09-01 to 2025-08-31) · follow-up 2026-01-08
> - **URL:** https://github.blog/news-insights/octoverse/octoverse-a-new-developer-joins-github-every-second-as-ai-leads-typescript-to-1/ · https://github.blog/ai-and-ml/llms/why-ai-is-pushing-developers-toward-typed-languages · cited study: https://arxiv.org/abs/2504.09246
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both blog pages read (Octoverse page read except the last ~1,000 characters); the cited arXiv paper's abstract was read but **not** its body, so the "94% of compilation errors are type-check failures" figure is unverified at the primary source (the abstract does not state it)
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted)

## Summary
GitHub's 2025 Octoverse reports that in August 2025 TypeScript became the most used language on GitHub by monthly contributors, overtaking Python and JavaScript, and links the shift partly to AI-assisted development and partly to frameworks that scaffold TypeScript by default. A follow-up post argues that as agents produce more code nobody personally wrote, type systems act as a cheap safety net and contract between developers, frameworks and AI tools. The evidence is correlational (GitHub says so) and the main cited number comes from a 2025 paper we could only check at abstract level. For the factory it is the strongest broad, data-backed signal that typed, conventionally scaffolded stacks are where agent-written code is heading.

## Detailed notes

### Octoverse 2025 (report blog)
- **Ranking:** TypeScript passed Python and JavaScript in August 2025 to become #1 by distinct monthly contributors; lead over Python about 42k contributors. GitHub notes other indices may still rank JavaScript/Python higher.
- **Numbers (Aug 2025):** TypeScript 2,636,006 monthly contributors, +1.05M (+66.6%) year over year; Python about 2.6M (+48%); JavaScript about 2.15M, slowing as developers move to TypeScript.
- **Why TypeScript grew:**
  1. *Frameworks scaffold TypeScript by default:* the report lists Next.js 15, Astro 3, SvelteKit 2, Qwik, SolidStart, Angular 18 and Remix.
  2. *AI-assisted development:* types reduce ambiguity and catch LLM errors before production; cites a 2025 study that 94% of LLM-generated compilation errors were type-check failures.
  3. *Low setup cost:* Vite, ts-node, Bun, IDE auto-configuration.
- Frames the trend as a shift toward typed languages that make agent-assisted coding more reliable in production; also notes Copilot coding agent was involved in over 1 million PRs between May and September 2025.

### "Why AI is pushing developers toward typed languages" (Williams, Jan 2026)
- AI tools push developers toward popular, well-represented languages and toward tools that lower risk.
- Dynamic languages allow fast iteration but lack the checks typed languages provide; as the volume of code "you didn't personally write" rises, unchecked errors cost more.
- Types surface ambiguous logic and input/output mismatches; they are a shared contract among developers, frameworks and AI tools.
- Other typed languages growing fast: Luau (>194% YoY), Typst (>108%); Java, C++ and C# grew more than in prior years.
- Recommends weighing the level of typing (gradual, optional, strong) against how much you plan to automate. Ends with product promotion (Copilot CLI).

### The cited paper (abstract only)
- Mündler, He, Wang, Sen, Song, Vechev, "Type-Constrained Code Generation with Language Models" (arXiv 2504.09246, April 2025, rev. May 2025). Abstract: LLMs frequently generate code with typing errors; constraining decoding with a type system cuts compilation errors by more than half (on TypeScript). The 94% figure is not in the abstract.

## Key quotes
- Octoverse: "TypeScript overtook both Python and JavaScript in August 2025 to become the most used language on GitHub"
- Williams: "AI just increases the volume of 'code you didn't personally write,' which raises the stakes."
- Williams: "Type systems fill a unique role of surfacing ambiguous logic and mismatches of expected inputs and outputs."
- Williams: "Type systems don't replace dynamic languages."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet; Q29 is new) | — | — |
| "94% of LLM compile errors are type errors" (as repeated by GitHub) | Stated by GitHub citing arXiv 2504.09246; the paper's abstract does not contain the figure | ⚠️ unverified at primary source; don't quote until the paper body is checked |

## Relevance to our framework
- **(a) Idea to first spec:** no direct pattern; the spec only needs to name the stack pack.
- **(b) Stack and scaffold:** supports **"typed by default"** as an admission rule for stack packs (TypeScript strict, typed Python with a checker in CI, Go, or a framework with strong conventions and static analysis). The type checker becomes a mandatory, fast step in the pack's `verify` skill, since it is the cheapest back-pressure on agent output. It also shows that **the scaffolder's default is what wins**: frameworks that generate TypeScript by default drove adoption, so the factory's own scaffold default matters more than any guideline.
- **(c) First deploy and handover:** type checking in CI from the first commit means the app enters the normal lanes with that gate already green; adding strict types later to an untyped codebase is a migration project.
- Caveat: correlational, vendor-published data; use for direction, not for a numeric claim.
