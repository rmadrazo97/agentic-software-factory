# How AI assistance impacts the formation of coding skills

> **Source record**
> - **ID:** S-073
> - **Author / org:** Judy Hanwen Shen and Alex Tamkin (Anthropic; Anthropic Safety Fellows Program)
> - **Type:** paper (randomized controlled trial; research blog post with arXiv paper 2601.20245)
> - **Date:** 2026-01-29
> - **URL:** https://www.anthropic.com/research/AI-assistance-coding-skills (paper: https://arxiv.org/abs/2601.20245)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the Anthropic research post was read in full; the arXiv paper itself was not read
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
A randomized controlled trial with 52 mostly junior software engineers learning an unfamiliar Python async library (Trio). The AI-assisted group scored 17% lower on an immediate mastery quiz (50% vs 67%, about two letter grades), with the biggest gap on **debugging**, while finishing only slightly faster (not statistically significant). How people used AI mattered: those who delegated code generation scored below 40%, while those who asked conceptual questions or requested explanations scored 65%+. The authors warn that aggressive AI adoption may stunt the skills juniors need to *oversee* AI-written code, and that agentic tools like Claude Code likely have stronger effects than the chat sidebar tested. This is the key primary evidence for the "junior learning" critique of agent-first organisations.

## Detailed notes
- **Question.** Does AI help people learn new skills on the job, or does cognitive offloading undermine skill formation and understanding of the code they write?
- **Design.** 52 mostly junior engineers, each using Python weekly for 1+ years, somewhat familiar with AI assistants, unfamiliar with Trio. Warm-up, then two Trio features in a self-guided-tutorial setup, then a quiz (participants were told a quiz would follow but asked to work fast). AI group had a sidebar assistant that could see their code and produce correct code on request.
- **Assessment.** Four skill types: debugging, code reading, code writing, conceptual understanding; weighted to debugging, reading and concepts as most important for overseeing AI-generated code.
- **Results.** AI group ~2 minutes faster (not significant). Quiz: 50% (AI) vs 67% (hand-coding); largest gap on debugging. Several AI users spent up to 11 minutes (30% of time) composing up to 15 queries. The no-AI group hit more errors (syntax and Trio concepts) and likely learned debugging by resolving them.
- **Interaction patterns (qualitative, not causal).**
  - Low scorers (<40%): *AI delegation* (fastest, few errors), *progressive AI reliance* (started asking, then delegated everything), *iterative AI debugging* (relied on AI to debug/verify; also slower).
  - High scorers (≥65%): *generation-then-comprehension* (generate, then ask follow-ups), *hybrid code-explanation* (ask for code plus explanations), *conceptual inquiry* (only conceptual questions; many errors resolved independently; fastest high-scoring pattern).
- **Implications (authors).** Under time pressure, juniors may use AI to finish fast at the cost of skill development, especially debugging. Productivity gains may erode the skills needed to validate AI-written code. Managers should design AI deployment so engineers keep learning; learning modes in LLM products exist for this. Getting "painfully stuck" may matter for mastery.
- **Limits.** Small sample; immediate quiz only (no long-term measurement); one library; chat-sidebar assistant rather than an agentic tool. The authors expect agentic coding tools to have *more pronounced* effects. Earlier Anthropic observational work found up to 80% time savings on familiar tasks; both may be true (faster on known skills, slower to acquire new ones).

## Key quotes
1. "We found that using AI assistance led to a statistically significant decrease in mastery." (Results summary)
2. "The largest gap in scores between the two groups was on debugging questions, suggesting that the ability to understand when code is incorrect and why it fails may be a particular area of concern if AI impedes coding development." (Results)
3. "Productivity benefits may come at the cost of skills necessary to validate AI-written code if junior engineers' skill development has been stunted by using AI in the first place." (Discussion)
4. "Cognitive effort—and even getting painfully stuck—is likely important for fostering mastery." (Discussion)
5. "Importantly, this setup is different from agentic coding products like Claude Code; we expect that the impacts of such programs on skill development are likely to be more pronounced than the results here." (Footnote)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-002: "Control inputs; junior learning erodes" attributed to Maddalone (who actually argues juniors will lead) | Independent RCT evidence that AI delegation reduces immediate mastery, especially debugging, for mostly junior engineers | ✅ supports the junior-learning concern with primary data (separate from the Maddalone attribution issue) |
| S-014 / F-001: comprehension debt | Shows a mechanism: delegation without comprehension lowers understanding of code just written | ✅ consistent |

## Relevance to our framework
- **Human hours:** when juniors and non-engineers work agent-first, the *mode of use* matters. The factory's human-session tooling could default juniors to explanation/learning modes and require them to answer "what does this change do" before submitting.
- **Review capacity over time:** our model depends on humans who can review and debug agent output; if the junior pipeline stops learning debugging, review capacity shrinks later. Engagements should include deliberate practice (e.g., juniors debug incidents first, agent assists) and rotation through AMS tickets with explanation-first agents.
- **Combine with S-065:** Anthropic itself reports sharply fewer junior hires; together they make "who becomes the next reviewer?" an explicit design question for long-running client factories.
