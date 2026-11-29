# My LLM codegen workflow atm

> **Source record**
> - **ID:** S-182
> - **Author / org:** Harper Reed (personal blog, harper.blog); credits friends Nikete, Kanno, Obra, Kris and Erik for parts of the workflow
> - **Type:** article (practitioner blog post)
> - **Date:** 2025-02-16
> - **URL:** https://harper.blog/2025/02/16/my-llm-codegen-workflow-atm/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (images not inspected)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
Harper Reed describes a three-step greenfield workflow that became one of the most copied "spec first" recipes: (1) **idea honing**, where a conversational LLM interviews you *one question at a time* until it can compile a developer-ready `spec.md`; (2) **planning**, where a reasoning model turns the spec into a `prompt_plan.md` of small, test-driven, incrementally wired steps plus a `todo.md` checklist; (3) **execution** with a codegen tool that checks items off. For existing ("legacy modern") code he skips the big spec and plans per task. The post matters to us because it is an early, concrete, prompt-level example of *AI-led elicitation that ends in a file*, and of keeping the whole process as plain prompts and markdown.

## Detailed notes
**Framing.** Two paths: greenfield and "legacy modern" code. The workflow is "working well NOW" and may not last; it was built with friends and from shared practices online.

**Step 1: Idea honing (greenfield).**
- Uses a conversational model (ChatGPT 4o / o3 at the time).
- Prompt: ask the user one question at a time, each building on previous answers, with the goal of a detailed spec that can be handed to a developer; "dig into every relevant detail"; the idea is pasted into an `<IDEA>` slot.
- No fixed number of questions: the brainstorm "will come to a natural conclusion".
- Closing prompt: compile the findings into a "comprehensive, developer-ready specification" covering requirements, architecture choices, data handling, error handling and a testing plan.
- Output saved as `spec.md` in the repo. He also reuses the spec to have a reasoning model poke holes in the idea, or to produce a white paper or business model.

**Step 2: Planning.**
- The spec goes to a reasoning model (o1, o3, r1) with one of two prompts (TDD and non-TDD). Both ask for a step-by-step blueprint, then repeated breakdown into small chunks "small enough to be implemented safely with strong testing, but big enough to move the project forward", each emitted as a separate codegen prompt that builds on the previous ones and ends by wiring things together, with no orphaned code.
- Output: `prompt_plan.md`, then a `todo.md` checklist ("Be thorough") that the codegen tool ticks off, which keeps state across sessions.
- Planning takes "maybe 15 minutes".

**Step 3: Execution.** Works with many tools (Copilot Workspace, aider, Cursor, Claude Engineer, sweep.dev, ChatGPT, claude.ai); he prefers raw Claude (pasting prompts) or aider (which runs tests and debugs). He sets up the boilerplate and tooling himself first, because Claude otherwise drifts to React. Success "really depends on how well step 2 went".

**Non-greenfield.** Plans per task instead of per project. Packs the codebase with repomix and pipes it through the `llm` CLI via `mise` tasks to generate code reviews, GitHub issues and lists of missing tests; works on a branch.

**Caveats he names.** Easy to get "over my skis" and lose track; the planning doc and tests are what keep it under control. Back-and-forth is tedious; the tools are single-player and merges between bots are messy; waiting time is real. He also acknowledges environmental concerns of skeptics.

## Key quotes
1. "Ask me one question at a time so we can develop a thorough, step-by-step spec for this idea." (Step 1 prompt)
2. "can you compile our findings into a comprehensive, developer-ready specification?" (Step 1 closing prompt)
3. "make sure that the steps are small enough to be implemented safely with strong testing, but big enough to move the project forward." (Step 2 prompt)
4. "The success really depends on how well step 2 went." (Step 3)
5. "This is working well NOW, it will probably not work in 2 weeks, or it will work twice as well." (Intro)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet for Q1) | — | — |

## Relevance to our framework
Informs the Intake plane (Q1).
- **(a) Classifying requests:** only a coarse split, greenfield vs. existing code. For existing code he does *not* run the full interview; he plans per task. That is a size/type signal we can encode: "new product or large new surface" triggers the interview, "change to existing code" triggers a lighter per-task plan.
- **(b) How much to ask:** the stopping rule is "until it comes to a natural conclusion", one question at a time. For our medium class, a capped variant (one question at a time, stop at N or when the model has no open decisions) is a direct adaptation.
- **(c) Spec format and approval:** a three-file chain `spec.md` → `prompt_plan.md` → `todo.md`, where the plan is test-first and each step must be wired in. There is no explicit human approval gate beyond the author reading the spec; we would add the approval at `spec.md`, and the validation contract (F-007) would come from the spec's "testing plan" section.
- **(d) Skills and markdown:** the entire process is three prompts and three markdown files, which is exactly the "process is content" shape of ADR-0003. The interview prompt and the planning prompt map one-to-one onto two skills.
