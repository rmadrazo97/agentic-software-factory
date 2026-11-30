# Automating the Enterprise with Foundation Models (ECLAIR)

> **Source record**
> - **ID:** S-544
> - **Author / org:** Michael Wornow, Avanika Narayan, Krista Opsahl-Ong, Quinn McIntyre, Nigam H. Shah, Christopher Ré (Stanford University, Hazy Research)
> - **Type:** paper (arXiv 2405.03710, cs.SE)
> - **Date:** 2024-05-03 (v1)
> - **URL:** https://arxiv.org/abs/2405.03710 (+ HTML https://arxiv.org/html/2405.03710v1; code https://github.com/HazyResearch/eclair-agents)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (HTML; inline maths symbols did not render, so a few variable names are missing, but all numbers below come from tables or prose)
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (paper is CC BY 4.0; we keep paraphrased notes and short quotes)

## Summary
ECLAIR is the clearest research statement of the "shadowing" idea for knowledge work: a multimodal model **learns a workflow by watching a person do it** (Demonstrate), **executes it on the GUI** (Execute) and **checks its own work** (Validate). Two enterprise case studies (a hospital revenue-cycle team and a large B2B company) show why the incumbent route, process mining plus hand-built RPA bots, stalls: 12 to 18 months to set up, about 60% initial accuracy, and ongoing maintenance by full-time staff. On 30 web workflows, GPT-4 wrote SOPs from a demonstration that were good enough to complete 93% of workflows when given the task description, key-frame screenshots and the click/keystroke log, but only 60% from the description alone. Execution was much weaker (40% end-to-end with an SOP, 17% without), and step-level self-checking was poor. It matters to us because it measures which **inputs** make a learned procedure accurate and shows that **learning the procedure is far easier than running it unattended**.

## Detailed notes

### Why RPA plus process mining stalls (case studies)
- RPA hard-codes rules for a bot; process mining finds which workflows to automate. Three failure modes surfaced in interviews:
  - **Set-up cost:** a specialist must map the workflow and script the bot; UiPath estimates 3 to 6 months to become proficient. B2B case: 12 months from kickoff to deployment. Hospital: about 18 months.
  - **Brittle execution:** rules break when a button moves or a field is renamed. B2B bot: 60% accurate at first, 6 months to reach 95%. Hospital: quarterly EHR updates and payer website changes broke the bot; the hospital ended up building a custom API for it; the bot saved about 0.2 FTE and covered two narrow workflows.
  - **Maintenance:** the B2B bot needed 2 FTEs of continual monitoring. Both organisations declined to expand RPA to more workflows.
- Root cause named by the authors: **tacit expertise** is hard to encode as fixed rules.

### Problem formulation
- A workflow is a sequence of states and actions performed by workers following an SOP; afterwards an audit checks completion. Goal: automate from human demonstrations and written SOPs, operating the GUI directly because many workflows have no API.

### Demonstrate: SOPs from recordings (30 workflows, WebArena sites)
- ECLAIR learns from **passively collected demonstrations without changing model weights**, to cut labelling cost and to avoid the known bias when people describe their own work from memory.
- Ablation of inputs, scored by a human annotator against a hand-written SOP (precision, recall, and "correctness": can I complete the workflow by following this SOP?):

| Input | Missing steps | Incorrect steps | Precision | Recall | Correctness |
|---|---|---|---|---|---|
| Workflow description only | 1.57 | 3.58 | 0.75 | 0.81 | 0.60 |
| + key-frame screenshots | 0.67 | 1.05 | 0.89 | 0.92 | 0.90 |
| + key frames + action log | 0.63 | 0.57 | 0.94 | 0.95 | 0.93 |

- Adding the action log nearly halves hallucinated steps. No workflow-specific prompt engineering. Video was pre-processed into key frames using heuristics (aligned to clicks and keystrokes); the authors suggest a model that reads video directly may do better.

### Execute
- **Next-action suggestion:** with an SOP in context, step accuracy rose from 0.83 to 0.92 and **end-to-end completion from 0.17 to 0.40** (up to 23 points).
- **Grounding** (mapping "click Submit" to a pixel location) is the bottleneck: GPT-4 alone 5 to 7%; GPT-4 with set-of-marks boxes from a YOLO detector about 58 to 62%; the GUI-specialised CogAgent about 70% overall. Small elements are hardest. Detecting elements is not the problem; choosing the right one is.
- The model also struggles to break high-level steps ("search X") into atomic actions.

### Validate
- **Actuation** (did this action take effect?): F1 0.90.
- **Integrity constraints** (is this action viable in this state, e.g. field focused before typing?): F1 0.47. The authors conclude current models cannot self-monitor well enough for enterprise use.
- **Workflow completion** from a trace: F1 0.87; **trajectory followed the SOP**: F1 0.85 (on synthetic negatives made by truncating, shuffling or deleting frames).

### Discussion: what deployment needs
- The bar is workflow-specific: accuracy must be high enough that fixing errors costs less than the time saved (95% was enough to deploy the B2B bot).
- **Error handling in tiers:** model self-validation, programmatic heuristics (e.g. deviation from average run time), and limited human spot checks (random audits, screenshots of confirmation screens), whose outputs become training data.
- **Human hand-offs:** the SOP can mark steps where control passes to a human (e.g. a physician sign-off, authentication), or a list of sensitive actions can force a hand-off automatically, like an interrupt.
- **Self-improvement:** repeated runs can build a library of reusable "skills".

## Key quotes
1. (Introduction) "ECLAIR uses multimodal FMs to learn from human workflow expertise by watching video demonstrations and reading written documentation."
2. (Introduction) "In our B2B case study, the RPA bot was initially only 60% accurate and took 6 months of improvement to reach 95%."
3. (§4.3.1) "These results suggest that current multimodal FMs cannot adequately self-monitor for enterprise use cases."
4. (§5) "the SOP could mark steps where the model transfers control to a human."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: review capacity is the limit; approvals are risk-tiered | Deployment bar is "cost of correcting errors < efficiency gain"; tiered checks with limited human spot checks; sensitive steps hand off to a human | ✅ consistent; adds per-step hand-off marks |
| Values 5 (safe by structure): rules must hold without the model's judgement | Model self-validation of step viability is weak (F1 0.47) | ✅ supports not relying on the agent's self-check |
| Context design: steps go in skills, facts go in context | An SOP is the right carrier for learned steps; it doubles completion when given in context | ✅ consistent |

## Relevance to our framework
- **Planes:** intake (a new kind of input: traces of human work), control (skills as learned SOPs), verification (hand-off marks, tiered checks).
- **What it adds to shadowing (Q33):** the input recipe. A procedure drafted from **intent + screenshots + action log** is far better than one drafted from a description or interview (correctness 0.93 vs 0.60). Raw video is the weakest form; a structured event trace is the strongest.
- **What fails:** running the learned procedure on a GUI unattended (40% completion; 70% grounding at best), and the agent checking its own steps.
- **(a) Pattern:** Demonstrate → Execute → Validate, with the learned SOP as the artefact, sensitive steps marked as human hand-offs, and tiered error handling.
- **(b) Lightest adoption:** a shadowing run produces a **draft skill by pull request** (our draft → certify rule): SOP steps, inputs and decision points, plus `handoff:` marks on steps that need a person. Ask the contributor for an intent line, screenshots and an event log, not only a video. Prefer API/tool steps over GUI clicking wherever a tool exists, because GUI execution is the weak link.
- **(c) Values:** serves *everyone builds* (a non-engineer contributes by doing their job once on record), *borrow proven parts* (SOP format, existing skill files). Strains *safe by structure* if we let the agent run GUI steps unattended; the hand-off marks and fixed checks keep it inside *autonomy inside bounds*.
