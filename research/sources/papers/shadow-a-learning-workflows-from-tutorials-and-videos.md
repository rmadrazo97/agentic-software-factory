# Learning computer-use workflows from tutorials and screen-recorded videos: AgentTrek, Synatra, OS-Genesis, VideoAgentTrek, and inference-time learning from online videos

> **Source record**
> - **ID:** S-547
> - **Author / org:** (1) Yiheng Xu, Dunjie Lu, Zhennan Shen, Junli Wang et al. (AgentTrek); (2) Tianyue Ou, Frank F. Xu, Aman Madaan, Jiarui Liu et al. (Synatra); (3) Qiushi Sun, Kanzhi Cheng, Zichen Ding, Chuanyang Jin et al. (OS-Genesis); (4) Dunjie Lu, Yiheng Xu, Junli Wang, Haoyuan Wu et al. (VideoAgentTrek); (5) Yujian Liu, Ze Wang, Hao Chen, Ximeng Sun et al. (Learning from Online Videos at Inference Time)
> - **Type:** papers (five arXiv papers, read together)
> - **Date:** (1) 2024-12-12; (2) 2024-09-24; (3) 2024-12-27; (4) 2025-10-22 (ICLR 2026); (5) 2025-11-06
> - **URL:** (1) https://arxiv.org/abs/2412.09605 · (2) https://arxiv.org/abs/2409.15637 · (3) https://arxiv.org/abs/2412.19723 · (4) https://arxiv.org/abs/2510.19488 · (5) https://arxiv.org/abs/2511.04137 (HTML versions read)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstracts, method sections and main results of all five read; appendices and most ablations not read. Some inline numbers in prose did not render in the HTML; numbers below come from abstracts, tables or prose that rendered
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (licences: (1) CC BY-NC-ND 4.0, (2) arXiv non-exclusive, (3) CC BY 4.0, (4) CC BY 4.0, (5) CC BY 4.0)

## Summary
These five papers are the research frontier on turning **indirect traces of human work** (written tutorials, how-to videos, random exploration) into **demonstrations an agent can use**. They share one pipeline shape: harvest traces, **label actions** (from text, or from video via an "inverse dynamics" model that infers clicks and typing from frames), **segment** into short sub-tasks with a goal each, **replay or verify** in a real environment, and **filter** with a model-based judge before use. Costs are low ($0.55 per verified trajectory in AgentTrek; $0.031 per synthetic demonstration in Synatra vs about $0.8 for a human one). Gains are real but modest in absolute terms (OSWorld-Verified 9.3% → 15.8% from video pretraining; WebArena 47.3% → 51.5% from videos used in context). The most relevant result for shadowing: **structured, segmented trajectories from a video help; the video's transcript alone does not**.

## Detailed notes

### (1) AgentTrek: guided replay of web tutorials
- Pipeline: filter tutorial-like text from a web corpus (keyword/length pre-filter: 92.69% recall on 285 labelled samples, 20.8 billion → 68.8 million entries; GPT-4o-mini labeller F1 88.5% vs humans; FastText classifier F1 89.5% → about 18.8 million likely tutorials); rewrite each into a standard template (platform, task, prerequisites, steps, expected result) for about $0.89 per 1,000; a VLM agent **replays** the tutorial in a real browser while all observations, reasoning and actions are recorded; a separate **VLM evaluator** judges whether the trajectory followed the instructions and completed all key parts.
- Evaluator accuracy against a human-reviewed gold set: GPT-4o 84.0% on replayed tutorials (human review of 1,081 trajectories, 558-sample gold set).
- Replay costs about 86,000 tokens per task; about $215 per 1,000 tasks with GPT-4o. Overall **$0.551 per high-quality trajectory**, no human annotators.

### (2) Synatra: indirect knowledge into direct demonstrations
- Sources of "indirect knowledge": tutorials written for people (e.g. wikiHow GUI how-tos) and randomly sampled web pages. An LLM turns them into demonstrations represented as **programs** (action calls with comments), which beat a natural-language format in ablation.
- Two filters: format and coherence checks; then **next-state prediction** to drop actions that would have no effect.
- 100k synthetic demonstrations fine-tune a 7B CodeLlama that beats comparably sized open models on Mind2Web, MiniWoB++ and WebArena and beats GPT-3.5 on WebArena and Mind2Web.
- **Cost:** $0.031 per valid sample, about 3% of a human demonstration (Mind2Web human trajectories cost about $0.8 each). With the same number of examples, synthetic data with broad coverage beat limited-domain human data (MiniWoB++ +17.81% vs +3.96%; WebArena +4.56% vs failing entirely); the human data lacked information-seeking tasks and did not state when to stop.
- Learning from indirect sources alone is hard; sources complement each other.

### (3) OS-Genesis: reverse task synthesis
- Instead of starting from predefined tasks, an explorer clicks through Android and web apps (rule-based, with GPT-4o filling input fields) and records (before-state, action, after-state) triples.
- An annotation model turns each triple into a **low-level instruction** ("click the dropdown to show options"), then infers a plausible **high-level task** it belongs to ("configure application settings"); the agent then executes those tasks to produce full trajectories.
- A **trajectory reward model** (GPT-4o) grades completion and coherence on a scale, and training samples trajectories by reward instead of discarding incomplete ones.
- AndroidWorld success with Qwen2-VL-7B: OS-Genesis 17.41% vs task-driven synthesis 6.25% and zero-shot 0.89% (GPT-4o zero-shot M3A agent: 23.70%).

### (4) VideoAgentTrek: pretraining from unlabeled screen recordings
- Problem: tutorial videos show what to do but carry no action labels.
- **Video2Action**, an inverse dynamics module: a video grounding model detects GUI actions with precise time boundaries, and an action-content recogniser extracts parameters (click coordinates, typed text).
- 39,000 YouTube tutorial videos → 1.52 million interaction steps. Continued pretraining then supervised fine-tuning.
- OSWorld-Verified task success 9.3% (fine-tuning only) → 15.8% (70% relative); AgentNetBench step accuracy 64.1% → 69.3%.

### (5) Learning from online videos at inference time (no training)
- Closest to "watch, then do": for each task, the agent searches for tutorial videos, filters them (top-10 by title and description, then a VLM checks content, e.g. drops a talking-head video or a Windows tutorial for an Ubuntu task), and a VLM labels actions over 20-frame windows (3-frame overlap).
- An LLM **filters out irrelevant actions** (aimless cursor moves), the action list is **segmented into short sub-sequences each given a textual objective** (hindsight relabelling when a segment does not finish the original goal), and a VLM drops incoherent segments.
- At each step, a two-stage selector picks **one** short trajectory to put in context.
- Results: WebArena all-sites 47.3% (AgentOccam baseline) → 51.5%; with transcripts only, 47.9%. OSWorld subset with at least one relevant video (211 tasks): 50.3%; ablations: no per-step selection (whole video in context) 45.8%, no action filtering 46.6%, no visual information 45.6%. One video per task 46.9% vs 3.6 videos 50.3%. Average steps 28.8 vs 30.3 for the baseline.
- Transcript-only guidance did not help on OSWorld: visually grounded, structured trajectories are what carry the knowledge.

## Key quotes
1. (AgentTrek, abstract) "achieving a cost of just $0.55 per high-quality trajectory without human annotators."
2. (Synatra, abstract) "synthetic demonstrations prove to be only 3% the cost of human demonstrations (at $0.031 each)"
3. (VideoAgentTrek, abstract) "raw videos contain implicit demonstrations but lack explicit action labels."
4. (Inference-time videos, §4.2) "providing transcripts only does not improve the performance, which suggests that our structured, visually grounded demonstration trajectories are more useful than unstructured textual guidance during inference."
5. (Inference-time videos, §4.3) "This indicates the importance of splitting the video into short trajectories and dynamically selecting suitable trajectories at each step."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Values 5: safety from structure, not from a model's judgement | Every pipeline relies on a model judge (84% accurate in AgentTrek) to filter trajectories | ⚠️ fine for training data; not enough as a release gate for a client lane |
| Context design: answers are checked quotes, never a guess | Per-step guidance works best when it cites one short, specific segment, not a whole video | ✅ consistent with small cited units |

## Relevance to our framework
- **Planes:** intake (traces), control (skills), verification (filters before use).
- **What it adds to shadowing (Q33):** the **processing recipe** for raw recordings: label actions → drop noise → split into short goal-labelled segments → verify by replay or judge → keep only what passes. It also shows that **a client's own recordings are worth more than volume**: a few relevant demonstrations beat generic data, and transcripts or narration alone are not enough without the visual steps.
- **What fails:** absolute success stays low on real desktops (OSWorld 15.8% with pretraining); model judges are 74 to 84% accurate; videos for the wrong platform or version mislead.
- **(a) Pattern:** segment a recording into short sub-tasks with one-line objectives, filter irrelevant actions, and give the executing agent only the one segment relevant to its current step.
- **(b) Lightest adoption:** prose in the `core:shadow` skill: store each skill as short, goal-labelled sections (not one long procedure) so a run loads only the section it needs; use a **replay in a sandbox** as the pull request's evidence that the drafted steps work, instead of a model judge. No training, no video pipeline of our own: action labelling comes from the recorder tool the client already uses (seam).
- **(c) Values:** serves *borrow proven parts* (no training pipeline) and *protect human attention* (the owner sees a replayed run, not raw video). Strains *seams, not vendors* if we tied the lane to one recorder's format; a plain trace format at the seam avoids it.
