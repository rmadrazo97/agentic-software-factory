# Agent Workflow Memory

> **Source record**
> - **ID:** S-546
> - **Author / org:** Zora Zhiruo Wang, Jiayuan Mao, Daniel Fried, Graham Neubig
> - **Type:** paper (arXiv 2409.07429)
> - **Date:** 2024-09-11 (v1)
> - **URL:** https://arxiv.org/abs/2409.07429 (+ HTML https://arxiv.org/html/2409.07429)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstract, method (§2), WebArena and Mind2Web experiments (§3) read; later analyses and appendices (prompts, rule-based induction, workflow quality) not read. Some inline numbers in prose did not render; numbers below come from the tables and abstract
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (paper is CC BY-SA 4.0; we keep paraphrased notes and short quotes)

## Summary
AWM shows how to **generalise** observed task runs into reusable routines: a model reads one or more past trajectories (instruction plus steps), extracts common **sub-routines** at a finer grain than whole tasks ("search for a product", not "buy dry cat food and deliver it to my address", the paper's example), replaces example-specific values with **named variables** (the paper replaces "dry cat food" with "{product-name}"), and adds these workflows to the agent's memory as text. It works **offline** (from good examples, e.g. human annotations) and **online** (from the agent's own runs that an LLM evaluator judges successful). On WebArena it reached 35.5% success, beating the best autonomous baseline (23.5%) and a method using 14 human-written expert workflows (33.0%), with fewer steps. It matters to us because it is the research form of "turn traces into a skill", and its online mode shows the risk: routines induced from unverified runs can be wrong.

## Detailed notes

### Problem
- Agents trained or prompted with fixed examples do well on similar action sequences but are brittle when the task or site changes, and they do not learn across tasks.
- People abstract routines from experience and reuse them; AWM mimics this.

### Workflow representation
- A workflow = an NL description of its goal + a list of steps; each step has (1) an NL description of the current state ("Order {id} is shown"), (2) the reasoning for the action, (3) the action as an executable call (e.g. `click(...)`, `stop()`).

### Induction
- **LM-based induction:** prompt the model to extract common sub-routines from one or more experiences, at sub-task granularity, abstracting example values into placeholders. Output is split into separate workflows and stored. (A rule-based variant exists in the appendix; not read.)
- **Offline:** concatenate all training examples for a website in one prompt, induce workflows once, use the same memory for every test task.
- **Online, supervision-free:** solve test tasks one by one; an LLM evaluator labels each trajectory success or failure; successful ones are turned into workflows and added before the next task.
- Workflows compose: "find a place by its name", learned early, becomes the first part of a later "get the zip code of a place".
- AWM is run **per website**, keeping a small, relevant memory.

### Results
- **WebArena (GPT-4, online only):** total success 35.5% vs BrowserGym 23.5% (with HTML + accessibility tree), BrowserGym accessibility-tree only 15.0%, AutoEval 20.2%, WebArena baseline 14.9%, and SteP (14 human expert workflows) 33.0%. Average steps 5.9 vs 7.9 (BrowserGym ax-tree) and 46.7 (AutoEval). Abstract: +51.1% relative success.
- **Fast learning:** most gain comes in the first ~40 examples of a site, then plateaus.
- **Cross-template subset** (one example per task template, to rule out copying within a template): AWM 33.2% vs SteP 32.1% vs BrowserGym ax-tree 20.5%.
- **Mind2Web cross-task (offline):** GPT-4 step success 45.1% vs MindAct 36.2%; task success 4.8% vs 2.0%. Gains come mainly from better element choice (element accuracy 50.6 vs 41.6). Abstract: +24.6% relative.
- **Abstract routines beat concrete examples:** vs Synapse (retrieves whole training examples), AWM selects elements better because concrete examples bias the agent toward elements seen in them.
- **Following too closely:** action F1 is slightly lower than MindAct; workflows sometimes push actions that do not fit the current page. Agents find it hard to know where to diverge from a workflow.
- **Cross-website and cross-domain:** online and offline AWM beat MindAct on step success (cross-domain 35.5 online vs 18.6); task-level success stays very low (1 to 5%) on Mind2Web.
- **Online vs offline in-domain:** online can induce **wrong workflows from wrong runs** (the evaluator is imperfect) and degrade results; offline suffers when training and test tasks differ (buying on Amazon vs applying to Amazon jobs).

## Key quotes
1. (§1) "AWM induces workflows from agent trajectories by extracting reusable routines, and then integrates these workflows into agent memory to guide future task-solving processes."
2. (§3.2.1) "agents still encounter some challenges in identifying places to diverge from the workflow guidelines."
3. (§3.2.2) "AWMonline induces workflows from model-predicted trajectories that are not always correct, thus can lead to incorrect workflows that degrade model performance."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Context design: context learns only through reviewed changes; the curator works from service-computed numbers | Online induction from evaluator-judged runs can add incorrect workflows that hurt performance | ✅ supports reviewed changes over self-learning |
| Context design: facts go in context, steps go in skills | Steps are stored as reusable, parameterised routines separate from facts | ✅ consistent |
| S-521 (ACE): small itemised deltas, learning needs reliable signals | Same lesson from a different angle: unreliable success labels produce bad memory | ✅ consistent |

## Relevance to our framework
- **Planes:** control (skills as induced routines), observability and learning (where new routines come from).
- **What it adds to shadowing (Q33):** the **generalisation step**. A shadowed lane should not store "what Ana did on Tuesday"; it should store sub-routines with **variables** for the values that change, composed into larger tasks. A human-curated set of examples (offline) is safer than letting the lane learn from its own runs (online).
- **(a) Pattern:** induce parameterised sub-routines from several demonstrations; keep them per application; compose; mark where the routine may diverge.
- **(b) Lightest adoption:** the `core:shadow` skill writes each induced routine as a skill step list with `{placeholders}` and an inputs table, one skill per application area; it reuses an existing skill when a sub-routine already exists rather than writing a new one. Learning from the lane's own later runs goes through the existing curator path (a reviewed pull request citing executed signals), never straight into memory.
- **(c) Values:** serves *thin by default* (text skills, no new store), *borrow proven parts* (skills and git). Strains *autonomy inside bounds* if we ever enable online induction without review; the curator path keeps it bounded.
