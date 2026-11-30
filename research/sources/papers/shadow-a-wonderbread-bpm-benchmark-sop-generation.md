# WONDERBREAD: A Benchmark for Evaluating Multimodal Foundation Models on Business Process Management Tasks

> **Source record**
> - **ID:** S-545
> - **Author / org:** Michael Wornow, Avanika Narayan, Ben Viggiano, Ishan S. Khare and 13 others, Nigam H. Shah, Christopher Ré (Stanford University)
> - **Type:** paper (arXiv 2406.13264; NeurIPS 2024 Datasets and Benchmarks track)
> - **Date:** v1 2024-06-19; v2 2024-10-11 (read)
> - **URL:** https://arxiv.org/abs/2406.13264 (+ HTML https://arxiv.org/html/2406.13264v2; data and code https://github.com/HazyResearch/wonderbread)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstract, introduction, background, dataset, all six tasks, results tables and discussion read; appendices (annotator instructions, prompts, per-site breakdowns) skimmed only. Some inline numbers did not render in the HTML (noted where relevant)
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (paper is CC BY 4.0; we keep paraphrased notes and short quotes)

## Summary
WONDERBREAD is the only benchmark we found that measures the **understanding** half of shadowing: turning screen recordings of people's work into written procedures, splitting a recording into separate tasks, checking whether a run followed the procedure, and judging which of several ways of doing a task is best. It holds 2,928 human demonstrations of 598 workflows, each with a screen recording, a click/keystroke/scroll log, key frames and a hand-written SOP, from at least 4 people per workflow. Results: models write decent SOPs (GPT-4 F1 0.82 with intent, key frames and action log; recall 0.88), but they **hallucinate plausible steps**, segmenting a continuous recording is only moderately accurate, checking that a run followed the exact steps is poor (F1 0.27), and **ranking demonstrations by quality is essentially random** (Kendall 0.05). It matters to us because it tells us which parts of shadowing an agent can draft and which a person must decide.

## Detailed notes

### Motivation
- Business process management (BPM) has four stages: document, transfer knowledge, improve, automate. ML benchmarks test almost only end-to-end automation, yet documenting the workflow takes about 60% of a typical process project (citing a BPM source).
- Process mining today mixes event-log statistics, unsupervised ML, manual review of screen recordings and interviews. Interviews are accurate but slow; automated mining is faster but much less accurate (the "semantic gap").
- Text-only models miss about half the steps a human would include when building a process model from a written description (prior work), which motivates letting models watch the work directly.

### Dataset
- 598 workflows filtered from WebArena's 812 (four open-source site clones: e-commerce, CMS, forum, developer tool). 13 annotators recorded about 300 workflows each with a custom Python script; several months of quality assurance.
- Each demonstration: intent (one line), full screen recording (.mp4), action trace (.json: clicks, keystrokes, scrolls with elements, coordinates and page state before and after), key frames (.png per action), SOP (.txt, a step-by-step guide reflecting the annotator's reasoning).
- Average workflow: 7.8 steps, 37.2 seconds; 4.9 demonstrations per workflow. For 162 workflows annotators also ranked the 5 demonstrations by quality. 120 free-text questions a BPM consultant might ask.
- Stated limitation: no real enterprise data "due to privacy concerns"; only four websites; short workflows.

### Six tasks and results (zero-shot GPT-4, Claude 3 Sonnet, Gemini Pro 1)
- **SOP generation** (GPT-4-as-judge compares each generated step to the reference for semantic equivalence):

| Model and input | Precision | Recall | F1 |
|---|---|---|---|
| GPT-4, intent + key frames + trace | 0.80 | 0.88 | 0.82 |
| GPT-4, intent + key frames | 0.69 | 0.79 | 0.71 |
| GPT-4, intent only | 0.48 | 0.59 | 0.49 |
| Claude 3 Sonnet, all three | 0.72 | 0.85 | 0.76 |
| Gemini Pro 1, all three | 0.58 | 0.63 | 0.58 |

  Generated SOPs are longer than the reference (about 10 to 13 steps vs 8.4). Recall beats precision on average: models add steps that sound right but were not taken (e.g. "navigate to the admin page" when the recording started there).
- **Demo segmentation:** several demonstrations from the same website are concatenated, as a day's screen recording would be; the model assigns each frame to a workflow. GPT-4 adjusted Rand index 0.80 to 0.85; Gemini 0.53 to 0.58 (Gemini often left frames unassigned as prompts grew).
- **Question answering:** high on clarity and compactness, lower on soundness and completeness (hallucinated detail from what the model knows about similar real sites; omissions in long multimodal prompts). GPT-4 judge vs human raters: Pearson 0.80 to 0.89.
- **Demo validation:** did the run achieve the goal? GPT-4 F1 0.90. Did it follow the exact SOP steps? GPT-4 F1 0.27 (precision 0.52, recall 0.18); Gemini 0.25. Negatives are synthetic (truncated, shuffled or skipped states).
- **SOP ranking:** Kendall correlation with the human ranking 0.03 to 0.06 (std about 0.5), "essentially random".
- **SOP improvement:** given a recording, a weak SOP and a rubric, GPT-4 raised the judge score from 3.43 to 4.82 (out of 5) by iterating.

### Discussion
- Enterprise use needs 0.99+, far above these numbers. Gaps named: alignment with human judgement of workflow quality, long context (a one-minute workflow already yields dozens of actions and frames), and low-level step understanding (may need GUI fine-tuning).
- Ways to scale data: synthetic agent demonstrations with rejection, crowdsourcing, a willing enterprise running the recording script, scraping how-to videos.
- The authors frame the benchmark as a counterpoint to "automate everything": augment people, document and improve workflows.

## Key quotes
1. (Abstract) "simply documenting the relevant workflow takes 60% of the time of the typical process optimization project"
2. (§5.1) "Most model-demonstration pairs have higher recall than precision (avg. 0.06 points), indicating a tendency to hallucinate workflow steps."
3. (Introduction) "when prompted to classify whether a demonstration exactly followed a specific sequence of steps, the peak F1 achieved is 0.27."
4. (§5.3) "The best model achieves a mean Kendall correlation of 0.05 with a standard deviation of 0.47, indicating essentially random rankings."
5. (§6, Limitations) "dataset construction was constrained by our lack of access to real-world enterprise data due to privacy concerns."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Values 8 (protect human attention): people get a brief with evidence only when needed | Models can draft (F1 0.82) but cannot judge which way of working is best (Kendall ≈ 0.05) | ✅ supports: the person decides, the agent drafts |
| Context design: draft is an open pull request, certified is merged | Generated SOPs add plausible but untaken steps; precision < recall | ✅ supports a human certify step |
| F-002: primary beats secondary; never quote numbers we cannot trace | Benchmark numbers are on short web workflows in four sites; not real enterprise data | ⚠️ caveat: treat as upper-bound evidence for real work |

## Relevance to our framework
- **Planes:** intake (traces), control (skills drafted from traces), verification (what checks a shadowed lane can rely on).
- **What it adds to shadowing (Q33):** a split of the work. **Agent drafts:** the SOP, the answer to "what is this task for", a list of steps, an improved SOP against a rubric. **Person decides:** which variant is the "right" way, where a long recording splits into tasks, and whether a run followed the exact steps. Checks should be on **outcomes** (goal reached: F1 0.90), not on step-by-step conformance (F1 0.27).
- **(a) Pattern:** record one known task several times (by several people), each with intent + trace + key frames; draft an SOP; let the owner pick the preferred variant; verify outcomes, not step order.
- **(b) Lightest adoption:** in a `core:shadow` skill, ask for **an intent line per recording** (avoids the segmentation problem), at least two demonstrations, and the action log; the pull request lists every drafted step with the frame it came from so the owner can strike hallucinated ones; the lane's check tests the end state (record, file, message produced), not the click path.
- **(c) Values:** serves *protect human attention* (the owner reviews a cited draft, not raw video) and *safe by structure* (outcome checks rather than model judgement). Strains *everyone builds* slightly: the contributor must record with intent and more than once.
