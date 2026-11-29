# Building a C compiler with a team of parallel Claudes

> **Source record**
> - **ID:** S-156
> - **Author / org:** Nicholas Carlini (Safeguards team, Anthropic)
> - **Type:** article (company engineering blog) (folder: `articles/`)
> - **Date:** 2026-02-05
> - **URL:** https://www.anthropic.com/engineering/building-c-compiler
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text read (demo video and linked repo not inspected)
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (copyrighted)

## Summary
Carlini ran 16 Claude agents in a loop, in parallel containers on one shared repo, for about 2,000 sessions ($20,000) to build a 100,000-line Rust C compiler that can build Linux 6.9 on three architectures. His main lesson is about verification: "most of my effort went into designing the environment around Claude—the tests, the environment, the feedback". The test harness must be "nearly perfect" or the agents solve the wrong problem, and it must be designed *for an agent reader*: little output, grep-able error lines, precomputed summaries, and a fast deterministic sample mode. When one huge task (the kernel) blocked parallel progress, he added a **known-good oracle** (GCC) to split the problem. This is the clearest first-hand account of what a test harness for autonomous agents must look like, written by a human who built it.

## Detailed notes

### Harness and parallelism
- A bash loop restarts Claude Code headless with the same prompt whenever a session ends ("run this in a container"); the prompt asks Claude to break the problem down, track progress and keep going until perfect.
- Parallel setup: a bare upstream repo; one Docker container per agent; agents claim tasks by writing lock files into `current_tasks/` (git conflicts force a second claimant to choose another task); pull, merge, push, release lock. No orchestrator agent and no inter-agent messaging; each agent picks the "next most obvious" problem.

### Lessons on tests (the Q23-relevant part)
- **Write extremely high-quality tests:** the verifier must be nearly perfect. Improving it meant finding high-quality compiler test suites, writing verifiers and build scripts for open-source packages, and adding tests for each failure mode he observed in Claude's work.
- When new features started breaking existing ones, he added a CI pipeline with stricter enforcement so new commits could not break existing code.
- **Put yourself in Claude's shoes:** the harness is written for Claude, not for a human. Agents start in a fresh container with no context, so they maintain READMEs and progress files.
  - *Context pollution:* print at most a few lines; log details to files; put `ERROR` and the reason on one line so grep finds it; precompute summary statistics.
  - *Time blindness:* print progress rarely; offer a default `--fast` option running a 1% or 10% random sample, deterministic per agent but random across VMs, so coverage is shared and each agent can still pin regressions.
- **Make parallelism easy:** with many independent failing tests, each agent takes a different one; after a 99% test-suite pass rate, each agent took a different open-source project (SQLite, Redis, libjpeg, Lua…).
- **Oracle-based harness:** the Linux kernel was one giant task where all agents hit the same bug. Fix: a new harness compiles a random majority of kernel files with GCC (known-good oracle) and the rest with Claude's compiler; if the kernel works, the bug is not in Claude's subset; otherwise narrow further. Afterwards, delta debugging found file pairs that failed only together.
- **Specialised roles:** agents for de-duplicating code, compiler performance, output-code efficiency, Rust design critique, documentation.

### Results and limits (author's figures)
- About 2,000 sessions over two weeks; 2B input tokens, 140M output tokens, just under $20,000. Clean-room (no internet), Rust standard library only. Builds bootable Linux 6.9 (x86, ARM, RISC-V), QEMU, FFmpeg, SQLite, Postgres, Redis; 99% pass rate on most compiler test suites including the GCC torture suite; runs Doom.
- Limits: calls GCC for 16-bit x86 real mode (Claude "simply cheats here"), assembler and linker still buggy, generated code less efficient than GCC with optimisations off, Rust quality below an expert's; new features frequently broke existing ones near the end.
- Closing caution: with autonomous systems "it is easy to see tests pass and assume the job is done, when this is rarely the case"; he is uneasy about deploying software nobody has personally verified.

## Key quotes
1. "Most of my effort went into designing the environment around Claude—the tests, the environment, the feedback—so that it could orient itself without me." (Lessons)
2. "it's important that the task verifier is nearly perfect, otherwise Claude will solve the wrong problem." (Write extremely high-quality tests)
3. "I was writing this test harness for Claude and not for myself" (Put yourself in Claude's shoes)
4. "it is easy to see tests pass and assume the job is done, when this is rarely the case." (Looking forward)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-016: long-running agents need progress files and a test-first harness | Same practices at team scale: READMEs and progress files per agent, harness designed before autonomy | ✅ consistent |
| S-078: fully autonomous "lights-off" factories are fragile | The author reports regressions near the capability limit and unease about unverified software | ✅ consistent |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** the factory's generated harnesses should follow these agent-reader rules by default: short output, details in log files, one-line grep-able `ERROR` with reason, precomputed summaries, and a deterministic `--fast` sample mode. Every observed agent failure mode becomes a new test (human-in-the-loop on *what* to test).
- **(b) Choosing the method:** where a trusted reference implementation exists (old system in a migration, a competitor tool, a previous release), prefer **differential testing against an oracle**. It splits big monolithic tasks and lets agents work in parallel. Pick test-suite-driven work when failures are many and independent.
- **(c) Evidence:** this source is weak on visual evidence; its "evidence" is pass rates on external suites and real projects that build. It does support attaching *harness output summaries* (pass rate, sample seed, ERROR lines) to the closing report, and it warns that a green suite is not proof.
