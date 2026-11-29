# Context vs Prompt vs Loop vs Harness Engineering: The Four-Layer Agent Stack

> **Source record**
> - **ID:** S-033
> - **Author / org:** beamnxw (X account "@beamnxw", individual creator; no organization stated)
> - **Type:** social post (X article)
> - **Date:** 2026-11-09
> - **URL:** https://x.com/beamnxw/status/2119806541821776215 (X article id 2119469016557187072, read via https://api.fxtwitter.com/beamnxw/status/2119806541821776215)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (all text and all embedded markdown tables/code blocks. The embedded images and quoted tweets were not opened, except three quoted tweets checked for attribution: Addy Osmani's X articles "Loop Engineering." (2026-06-08) and "Agent Harness Engineering" (2026-05-09), and a third-party summary of a Boris Cherny interview)
> - **Cited in:** landscape/04 §3, landscape/06 (source matrix), deep-dives/observability-and-learning/production-tracing §1 and §6, living-context-and-trace-sweeps §3, deep-dives/agent-design/agent-specs-and-constitution §1, deep-dives/agent-design/skill-authoring-and-lifecycle, deep-dives/economics/roi-and-maintenance-economics §4
> - **Content policy:** notes only (copyrighted)

## Summary
The article argues that prompt, context, loop and harness engineering are not synonyms but four nested layers of one agent stack, each with its own unit of work, failure modes and tools. The nesting rule: the harness implements loops, each loop step assembles context, and context contains prompts. It gives definitions, examples and "when it dominates" guidance for each layer, a worked example (migrating auth to Clerk), and a symptom→layer→first-fix diagnostic table. Its key practical point is to find the failing layer before editing anything, because rewriting prompts can't fix a missing verification step. It is a conceptual explainer that curates ideas from Karpathy (context), Boris Cherny (loops) and Addy Osmani (loop and harness engineering). It reports no empirical data.

## Detailed notes

**Intro**
- Context, loop and harness engineering are "upgrades" to prompt engineering, but not interchangeable. Each layer has a guiding question: prompt = how do I word this message; context = what does the model see on this call; loop = what autonomous workflow repeats until a goal is met; harness = what code runs the loop, tools and verification reliably.
- Confusing layers is expensive. Rewriting prompts when the harness lacks verification won't fix silent failure loops, and a sophisticated harness with vague goals burns tokens. Token totals differ widely across harnesses, but token count is not a quality score.

**01 TL;DR table** (columns: unit of work / you design / typical artifacts / when it dominates)
- Prompt: one message; wording, format, CoT, few-shot; system prompt, user template; single-turn tasks, prototyping.
- Context: one model call; the full context package; CLAUDE.md, RAG chunks, tool list, history-pruning rules; multi-turn agents, RAG, cost control.
- Loop: the entire run; trigger → goal → verify → memory; `/goal`, cron, "Agent View", triage specs; autonomous coding, scheduled agents.
- Harness: runtime execution; tool sandbox, retries, checkpoints; Claude Code, LangGraph, custom orchestrator; production reliability, benchmarks.
- Nesting rule: Harness implements loops → each loop step assembles context → context contains prompts.

**02 Stack diagram**: nested boxes (harness ⊃ loop ⊃ context ⊃ prompt) with quoted tweets from Boris Cherny on self-verification loops and on `/loop` and `/schedule`, and Karpathy on "context engineering." Web-development analogy: prompt = button copy; context = page layout plus fetched data; loop = multi-step checkout flow; harness = browser/server/DB/auth/error handling.

**03 Layer 1, prompt engineering**: optimizing the text of individual messages (CoT, few-shot, roles, JSON schema, sampling, system-prompt structure). Unit: one message pair. Example: a vague "summarize" rewritten with role, format limits and a "don't invent a version" rule. Enough for one-shot transforms, early prototyping, and instruction misunderstanding. Not enough when the model lacks the codebase (context), needs 40 tool calls (loop), or tools hang or duplicate writes (harness).

**04 Layer 2, context engineering**: designing the full package per API call; Karpathy is credited with popularizing it "in mid-2026." Components: system prompt placement, history (keep/summarize/drop), retrieved chunks, tool definitions (3 vs 30), tool output truncation, CLAUDE.md (always loaded), SKILL.md (on trigger), MCP results. Four levers: content selection, structure/ordering (constraints first), token budget, cache placement (stable prefix before the cache breakpoint). Example: the same terse user message, wrapped in an always-loaded system block, a grep-retrieved snippet and a narrowed tool list. Claude Code surfaces: `~/.claude/CLAUDE.md`, `./CLAUDE.md`, SKILL.md, MCP servers, sandbox MCP. Dominates for RAG/codebase Q&A, sessions over ~10 turns, tool-selection errors, and cost (200k context that should be 40k).

**05 Layer 3, loop engineering**: designing the autonomous workflow: when to call the model, what goal must be satisfied, and how to know the run is done without a human typing each turn. Attributed to Addy Osmani popularizing it in June 2026, building on Boris Cherny ("my job is to write loops"). Five components, each with a bad-design symptom: Trigger (you still paste prompts), Goal (agent "finishes" but tests fail), Actions (can't reach GitHub/DB), Verification (infinite loops or premature stop), Memory (re-reads files, repeats edits). Example loop spec as YAML-like text: a weekday 08:00 cron P1-triage loop with goal "zero unassigned P1 issues," GitHub MCP actions, a verify script, a memory log, `max_iterations: 20`, `human_gate: none`. Prompt vs loop comparison: who drives turns, duration, output (text vs verified outcome), leverage (1× vs 10–100×), skill (phrasing vs systems design). Loop failure fixes: runs forever → max_iterations plus a no-progress detector; stops after one file → tighter goal plus test verification; confidently wrong → verifiable criteria; repeats edits → memory/checkpoint.

**06 Layer 4, harness engineering**: building or configuring the orchestration code that executes loops: parsing output, calling tools safely, retries, assembling context each turn, enforcing exit conditions. Cites Osmani's "Agent Harness Engineering." Pipeline: goal → context assembly → model call → parse → execute tools → capture → verify → loop/exit. Component table with ownership: task definition (loop designs, harness encodes), context manager, tool executor, loop controller (iteration limits, exit signals), verification (loop specifies, harness runs), retry/checkpoint, observability (logs, traces, cost meters), the last few all harness. Claim: LangChain's Deep Agents team improved Terminal-Bench 2.0 results through harness changes alone, so "better harness on same model > same harness on better model" for many agentic tasks. Products as harnesses: Claude Code, Cursor/Codex, LangGraph, OpenCode, custom.

**07 One real task across layers** ("Migrate our auth module to Clerk and make all tests pass")
- Prompt only: works on a toy repo, fails on a monorepo.
- + Context: CLAUDE.md with package manager, test command and auth file map; retrieve only the auth folder; expose only Edit plus Bash(test).
- + Loop: `/goal` trigger; goal = tests exit 0 AND auth routes use the Clerk SDK; verify = test command plus a grep for legacy imports; `max_iterations: 50`; memory in PROGRESS.md. "Agent runs until verified → not until it says 'done'."
- + Harness: sandboxed bash blocking `rm -rf`, lint hooks after every edit, a git stash checkpoint every 10 turns, transient-failure retries, per-step token logging, and a human gate before editing production env files.

**08 Diagnostic table** (symptom → likely layer → first fix), 11 rows: misunderstood wording → Prompt; missing facts → Context; ignores constraints mid-session → Context (move constraints up, repeat them); wrong tool → Context (fewer tools, better schemas); degrades after turn 15 → Context (summarize/prune); never completes → Loop (verifiable goal plus tests); completes wrongly → Loop (stronger verify step); repeats action → Loop (memory plus no-progress detector); duplicate writes → Harness (idempotent retries, checkpoints); hangs on a subprocess → Harness (timeouts, kill switches); can't debug → Harness (structured logs, traces). Rule: "Fix bottom-up within a layer, outer layers first across layers: if verification never runs, no prompt edit helps."

**09 Career map**: role focus → primary layers (e.g. autonomous coding agent → loop and harness; platform/agent infra → harness). Prompt engineering is table stakes; context is needed for any data-reading agent; loops for hours-long autonomy; harness when failure has a cost.

**10 Learning path** (images, not inspected) and **Bottom line**: four layers of one stack. Karpathy named the context crisis, Cherny the loop shift, and production teams name the harness when benchmarks move without new models. Ask "Which layer is actually failing?" Ends with self-promotion links.

### Additional details (from your full copy)
- **Web analogy** used in the article: Prompt = the copy on one button label; Context = the full page layout plus the data fetched for that view; Loop = the user journey, e.g. a multi-step checkout; Harness = browser, server, database, auth and error handling.

### Discussion under the post (replies, 2026-11-09 to 11-11)
- **"The layer under all four" (Halfcycle, @Halfcycleai):** all four layers answer *how*; none asks *what should be built*. An agent repeating one mistake all night is often chasing a goal nobody checked. The missing layer is "the decisions nobody made", settled before any code. *(The reply also promotes the poster's product.)* **Relevant to our biggest gap: the discovery → spec stage that sits in front of the four layers.**
- The other replies are general praise with no substance.

> Text cross-checked on 2026-11-29 against a full copy you provided; the notes above match it.

## Key quotes
1. "Nesting rule: Harness implements loops → each loop step assembles context → context contains prompts" (§01)
2. "A team that rewrites prompts when the harness has no verification step will never fix silent failure loops." (intro)
3. "Agent runs until verified → not until it says 'done'" (§07)
4. "Fix bottom-up within a layer, outer layers first across layers: if verification never runs, no prompt edit helps" (§08)
5. "Better harness on the same model > same harness on a better model - for many agentic tasks" (§06)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Title and author; "drawing on Karpathy, Cherny, Osmani" (landscape/04 §3) | Exact title. Quotes and cites Karpathy, Cherny and Osmani (plus LangChain Deep Agents) | ✅ confirmed |
| Four-layer table: units of work (single message / full package per call / complete job execution / execution environment and runtime) | Source: one message / one model call / entire run / runtime execution | ✅ confirmed |
| Loop artifacts: "`/goal` specs, scheduled tasks (cron), triage mirrors" | Source: "/goal, cron, Agent View, triage specs." "Triage mirrors" is a garble, and "Agent View" is missing | ⚠️ differs (minor transcription error) |
| Loop design elements: triggers, goal definition, actions, verification, memory | Same five loop components | ✅ confirmed |
| Harness design elements: sandbox isolation, retries, checkpoints, logs | Same ("tool sandbox, retries, checkpoints"; logs in diagram and components) | ✅ confirmed |
| Diagnostic matrix (4 rows: misreads → prompt; lacks context → context; stops early/loops forever → loop; tool failures/duplicates/hangs → harness) | Source has 11 rows across the same four layers. Our 4-row version is a faithful condensation | ✅ confirmed (condensed) |
| Fix for loop: "Define a verifiable goal; tune the self-verification step" | "Add verifiable goal + test verification"; "Strengthen verify step"; plus max_iterations and a no-progress detector (omitted in our doc) | ✅ confirmed |
| Date "Nov 2026" (production-tracing §6) | 2026-11-09 | ✅ confirmed |
| "Traces mapped across four distinct layers. Demonstrated that fixing multi-step agent stalls requires harness-level observability (checkpoints, sandbox exit codes) rather than prompt edits" (production-tracing §6, listed as "empirical production evidence") | A conceptual explainer with no trace data or empirical demonstration. It lists observability as a harness component and says "if verification never runs, no prompt edit helps" (a *loop* point). "Sandbox exit codes" is not mentioned | ❌ not in source (mischaracterized as empirical evidence) |
| Agent Spec mapped onto the four layers (prompt = persona; context = AGENTS.md/ADRs; loop = completion criteria and turn budgets; harness = sandbox, credentials, path allowlists, timeouts) (agent-specs §1) | Our own mapping. Consistent with the source's layer definitions, but the source does not discuss "agent specs," personas or credential scoping | ⚠️ our extension (consistent) |

## Relevance to our framework
- **Diagnostic lens:** confirmed as a usable taxonomy for incident triage in the factory (tag each failure with its layer and first fix). The 11-row diagnostic table is richer than our 4-row version and worth adopting in full.
- **Loop spec format:** the trigger/goal/actions/verify/memory/max_iterations/human_gate structure is a compact schema for our agent-role definitions and is compatible with our AgentSpec idea.
- **Harness plane:** a human gate before production env files, lint hooks after each edit, checkpoints every N turns, and per-step token logging are concrete defaults.
- **Reliability caveat:** the source is a creator's synthesis article with self-promotion, not primary research. Benchmark claims (Terminal-Bench via LangChain) and attributions ("Karpathy popularized … mid-2026," "Osmani popularized loop engineering in June 2026") are second-hand and should be cited to their originals if load-bearing.
