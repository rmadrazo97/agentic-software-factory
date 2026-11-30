# Learning skills from agent experience: Voyager (skill library), Agent Workflow Memory, Letta "Skill Learning" and SkillLearnBench

> **Source record**
> - **ID:** S-553
> - **Author / org:** Guanzhi Wang, Yuqi Xie, Yunfan Jiang, Ajay Mandlekar, Chaowei Xiao, Yuke Zhu, Linxi Fan, Anima Anandkumar (Voyager); Zora Zhiruo Wang, Jiayuan Mao, Daniel Fried, Graham Neubig (AWM); Letta (blog, no named authors); Shanshan Zhong, Yi Lu, Jingjie Ning, Yibing Wan, Lihan Feng, Yuyi Ao, Leonardo F. R. Ribeiro, Markus Dreyer, Sean Ammirati, Chenyan Xiong (SkillLearnBench)
> - **Type:** papers (arXiv) + company research blog
> - **Date:** Voyager 2023-05-25 (v2 2023-10-19); AWM 2024-09-11; Letta 2025-12-02; SkillLearnBench 2026-04-22
> - **URL:** https://arxiv.org/abs/2305.16291 (+ https://arxiv.org/abs/2409.07429, https://www.letta.com/blog/skill-learning/, https://arxiv.org/abs/2604.20087)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstracts only for the three papers; the Letta post read in full through a summarising fetcher. SkillLearnBench's abstract gives no numbers, so no human-vs-generated comparison is recorded here
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (copyrighted)

## Summary
The research line behind "turn experience into skills" is consistent: an agent that stores **successful procedures as reusable, inspectable artefacts** and retrieves them later does better than one that starts fresh. Voyager (Minecraft) kept a growing library of **executable code skills** verified by environment feedback; Agent Workflow Memory induced **reusable workflows** from past web tasks (+24.6% and +51.1% relative success); Letta turned coding-agent trajectories into **Markdown skills using Anthropic's skill-creator** (+36.8% relative on Terminal-Bench 2.0 when verifier feedback was included). SkillLearnBench (2026) tempers this: every method beats no skills, but gains are **inconsistent**, work best on tasks with **clear, reusable workflows**, and iterating on **self-feedback alone causes "recursive drift"**; external feedback is needed. For shadowing, the lesson is that the expert's trajectory is good raw material, but the expert's (or a test's) **judgement** is what makes the extracted skill trustworthy.

## Detailed notes

### Voyager (2023)
- Three parts: an automatic curriculum for exploration; a **skill library of executable code** for storing and retrieving complex behaviours; iterative prompting using environment feedback, execution errors and **self-verification**.
- Black-box GPT-4 calls, no fine-tuning. Versus prior state of the art: **3.3x** more unique items, **2.3x** longer distances, tech-tree milestones up to **15.3x** faster; the library transfers to a new world.
- Skills are "temporally extended, interpretable, and compositional", which the authors say compounds ability and alleviates catastrophic forgetting.

### Agent Workflow Memory (2024)
- Induces commonly reused routines ("workflows") from experience and supplies the relevant ones to guide later actions. **Offline** (from training examples) and **online** (from test queries as the agent works).
- Mind2Web and WebArena, 1,000+ tasks across 200+ domains: **+24.6%** and **+51.1%** relative success; fewer steps on WebArena. Online AWM's advantage grew from **8.9 to 14.0** absolute points as the train/test gap widened.

### Letta, "Skill Learning" (2025-12-02)
- Pipeline: run Letta Code (Sonnet 4.5, extended thinking) on **Terminal-Bench 2.0, all 89 tasks**; an LLM **reflection** judges whether the task was solved, checks reasoning and edge cases, flags repeated actions; a learning agent then uses **Anthropic's skill-creator** to write a skill (approaches, pitfalls, verification).
- Trajectory-only skills: **+21.1% relative (+9 points)**, cost **−15.7%**, tool calls **−10.4%**. With verifier feedback: **+36.8% relative (+15.7 points)**.
- Skills are `.md` files, "can be managed by git" and shared across an organisation. No human review step described; one benchmark, one model, no variance reported; the authors call the reflection step "relatively simple".

### SkillLearnBench (2026)
- 20 verified, skill-dependent tasks across 15 sub-domains; evaluates skill quality, execution trajectory and outcome. Methods: one-shot, self- or teacher-feedback, and "skill creator" methods.
- Findings: all methods improve on no-skill baselines but no method leads across tasks and models; **stronger LLMs do not reliably produce better skills**; continual learning helps tasks with **clear, reusable workflows** and struggles on open-ended ones; multiple iterations help **with external feedback**, while **self-feedback alone causes recursive drift**.

## Key quotes
1. "The skills developed by Voyager are temporally extended, interpretable, and compositional" (Voyager abstract)
2. "AWM flexibly applies to both offline and online scenarios" (AWM abstract)
3. "learned skills can boost performance by 36.8% relative (15.7% absolute)" (Letta)
4. "Continual learning improves tasks with clear, reusable workflows but struggles on open-ended tasks" (SkillLearnBench abstract)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| A lesson that changes a skill is judged on later live items by a person, never graded by the proposer (context "Shadow", F-006) | SkillLearnBench: self-feedback alone drifts; external feedback is what makes iteration help. Letta's bigger gain came from verifier feedback | ✅ supports the rule |
| Skills as Markdown in git (S-210, context) | Letta stores learned skills as `.md` files managed by git | ✅ confirmed |

## Relevance to our framework
- **Planes:** learning (skills), verification (feedback), control.
- **What it adds:** quantitative backing that trajectory → skill works, with the caveats that matter for shadowing a senior: target **recurring, well-defined workflows** first (release steps, migration recipes, triage routines), not open-ended judgement; and never let the proposer grade its own skill.
- **(a) Pattern:** reflect on a trajectory, extract a skill with pitfalls and verification steps, validate with external feedback (tests, CI, a reviewer), store as a versioned file.
- **(b) Lightest adoption:** the `shadow` skill drafts from the person's own session (S-551, S-552); the factory's existing gates are the external feedback: CI results on the proposal's test items and the I-028 shadow comparison on later live items. Start with one recurring workflow per client (context "Start small").
- **(c) Values:** *borrow proven parts* (skill-creator, Agent Skills format), *autonomy inside bounds* (no self-approved skill), *safe by structure* (a learned skill is a reviewed file, not hidden state). Strains *thin by default* if we chase benchmark-style eval harnesses; the gates we already have are enough to start.
