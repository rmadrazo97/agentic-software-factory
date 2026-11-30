# Harness Engineering: Building the Production Cage for Powerful Domain Agents

> **Source record**
> - **ID:** S-006
> - **Author / org:** Mike Chambers, Senior AI Specialist Developer Advocate, AWS
> - **Type:** talk (AI Engineer conference, ~20:45. The talk page does not name the edition; the speaker mentions having attended AI Engineer Melbourne earlier)
> - **Date:** 2026-09-14 (YouTube upload, "AI Engineer" channel)
> - **URL:** https://www.youtube.com/watch?v=gxVZ_1tuuq4 (+ talk page with transcript: https://ai.engineer/talks/gxVZ_1tuuq4-harness-engineering-building-production-cage ; transcript JSON https://ai.engineer/api/data/transcript?slug=youtube-bf4c09081cbc8efe51dd&format=json)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (full timestamped transcript from ai.engineer, plus the site's chapter write-up)
> - **Cited in:** landscape/01 §5 (Tejas Kumar & Mike Chambers bullet); 06-source-matrix row "Enterprise maturity & industry talks"
> - **Content policy:** notes only (copyrighted)

> **Note:** our docs merge this talk with Tejas Kumar's "Harnesses in AI: A Deep Dive" (AI Engineer Europe, May 2026). They are separate solo talks. See `tejas-kumar-harnesses-in-ai-deep-dive.md`.

## Summary
Chambers separates **agents we use** (Claude Code, Cursor, Kiro, productivity assistants) from **agents we build** for other people. He defines the harness by subtraction: remove the model, and what is left is the harness. For agents we use, harness engineering means team-wide harness standards (memory, skills, tools/MCP), plus infrastructure-as-code instead of agents clicking or calling the cloud directly (no more slop ops). For agents we build, it means decomposing the harness (loop, memory, identity, payments, skills, runtime, context, observability/evals) into components that **scale independently**. He demos this progression on AWS: a local Strands agent, then a session-managed agent with memory, then deployment via the Bedrock AgentCore CLI with separately managed memory and multi-tenant isolation. The last step is a config-only harness option (model plus system prompt) that he argues may cover about 80% of use cases. Despite the production-cage title, the talk is a product-oriented architecture walkthrough, not a security-boundary deep dive.

## Detailed notes
- **00:16 – Intro.** Background: the 2023 generative-AI course with Andrew Ng (approaching half a million enrolments); a 2025 MCP Lambda handler (~35k downloads/month); AWS's founding membership of the Agentic AI Foundation (Linux Foundation).
- **02:42 – Two kinds of agents.** *Agents we use*: token-maxing is fine. *Agents we build*: design carefully for the audience that will use them. The two chain together (I build an agent that you use).
- **03:50 – Defining harness.** Dictionary definition: straps and fastenings to control an animal, with model substituted for animal. References: a LangChain article and the martinfowler.com piece *Harness engineering for coding agents* (he notes Martin Fowler didn't write it). Working definition: the agent minus the model.
- **04:45–06:57 – Harness for agents we use.** A coding assistant's harness covers memory, skills, tools/MCP (e.g. documentation servers). Well-run teams now have **harness standards** deployed to every assistant, as they once had coding standards. He plugs the AWS "Agent Toolkit". Slop ops is the agent-era version of ClickOps: don't ask an agent to spin up an S3 bucket or EC2 directly; have it write **infrastructure as code**, so you still own your deployments.
- **06:57–08:26 – Harness for agents we build.** Same concerns plus the loop, scaling, payments, memory, identity, skills, runtime and context management. **Observability and evaluations** come last in his list, but he says they should be first. Don't put everything in one container and scale that. Scale each component separately. That, for him, is harness engineering.
- **08:26–12:04 – Local Strands demos (in Kiro).** (1) A minimal Strands agent with calculator and get-time tools; the framework manages the loop. He calls this only sort of a harness. (2) An agent with a **session manager** that rehydrates conversation history between invocations, plus a `remember` tool writing long-term memories to files. Demo: it "knows" he wants Australia to win the World Cup from earlier sessions, while admitting it doesn't know the outcome.
- **12:04–17:55 – Bedrock AgentCore deployment.** The AgentCore CLI scaffolds a hello-world agent (Python/TypeScript). Interface choices: HTTP, MCP or AG-UI. Any framework, any model (not only Bedrock). Short- and long-term memory are provisioned as **separate cloud infrastructure**, connected to and asynchronous from the agent. With a thin integration, the runtime provides **multi-tenant isolation**, so an agent written for one user can be scaled out, easing security and identity. `agentcore dev` gives a local web UI with live reload. `agentcore deploy` uses IaC to deploy, and the UI shows traces and stored memory.
- **17:58–19:15 – The skipped "harness" option.** If a system prompt plus MCP tools covers maybe 80% of agent use cases, AgentCore's built-in harness takes just JSON config (model plus system prompt) and deploys with no agent code.
- **19:15–20:28 – Wrap-up.** An overview of composable AgentCore capabilities (use any piece independently, e.g. only serverless long-term memory). Strands is open source and model-first.

## Key quotes
- [02:40] "There are two different types of agents."
- [04:51] "a harness, you take an agent, remove the model part from it, and everything that you have left, that's the harness."
- [06:20] "I don't want to see any more slop ops."
- [08:14] "And that to me is harness engineering."
- [18:23] "maybe 80% of um agentic use cases 80% of agent development is kind of solved already"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Kumar **and** Chambers, AI Engineer 2026, one deep dive | Separate solo talk. Video published Sept 2026; Kumar's is from AI Engineer Europe (May 2026). | ⚠️ differs |
| "production cages" | Only in the talk *title*. The content never develops a "cage" concept; it is about decomposing and scaling harness components on AWS. | ⚠️ title only |
| "operational safety boundaries in VPCs" | VPCs are never mentioned. Safety-adjacent points: IaC instead of agent-driven cloud changes ("slop ops"), multi-tenant isolation, identity as a harness component. | ❌ not in source (VPC) |
| "tool-call governance" | Not discussed. Tools/MCP are mentioned only as harness components. | ❌ not in source |
| "context management in the cloud" | Partially: session rehydration and short- and long-term memory as separately scaled cloud components. "Context management" is listed as a component but not elaborated. | ⚠️ partial |

## Relevance to our framework
- **Control plane / standards:** "harness standards" distributed to every engineer's assistant is a concrete governance artefact our factory could own and version, like coding standards.
- **Execution plane:** the rule "agents produce IaC, never mutate cloud directly" is a crisp guardrail for any factory task touching infrastructure.
- **Architecture:** decomposing the harness into independently scalable services (memory, identity, runtime, observability) is relevant if we host agents for clients. Observability and evals "should be first".
- **Caveat:** vendor talk (AWS AgentCore/Strands/Kiro). Treat the "80% of use cases" figure as an opinion, not data.
