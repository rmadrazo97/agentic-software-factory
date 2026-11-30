# The AI Vampire

> **Source record**
> - **ID:** S-072
> - **Author / org:** Steve Yegge (veteran engineer, ex-Amazon/Google; author of the Gas Town multi-agent orchestrator; at SageOx at time of writing)
> - **Type:** article (personal blog essay on Medium)
> - **Date:** 2026-02-11
> - **URL:** https://steve-yegge.medium.com/the-ai-vampire-eda6e4f07163 (read via the author's Medium RSS feed, https://medium.com/feed/@steve-yegge, which carries the full text; the page itself returned a bot check). Discussion: https://simonwillison.net/2026/Feb/15/the-ai-vampire/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (text from the RSS feed; images and captions not inspected)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Yegge, one of the loudest advocates of agentic coding, argues that working with agents is draining people. AI really does multiply output (he uses 10× for argument's sake), but that creates a **value-capture** fight: if employees work full days at 10×, the employer takes all the gain and burns them out; if they coast, the company loses to competitors. Agentic work is addictive (slot-machine rewards), early adopters set unrealistic standards, and leaders look at outliers and expect everyone to work like them. Because AI leaves humans only the hard decisions, he says sustained work at that intensity is only possible in short bursts, and proposes **3–4 hours of agent-driven work per day** as the new norm. It is an opinion piece, but it is the clearest first-hand burnout critique from an agent-orchestration practitioner.

## Detailed notes
- **Observation.** Since early January 2026 he has seen people overworking because of AI, and then a wave of articles about it. Metaphor: Colin Robinson, the energy vampire from *What We Do In The Shadows*.
- **10× is real (for the argument).** He claims a step change in late 2025 with Claude Code and newer Opus models; the effect only needs to be above ~2× for the "vampire" dynamic to start.
- **Value capture.** Scenario A: you work 8 hours at 10×; the employer captures all the value and you end exhausted. Scenario B: you work one hour and keep pace; you capture the value, but the company loses to competitors. The answer must lie in between.
- **Symptoms.** "Nap attacks" after long sessions; colleagues considering nap pods; massive daily fatigue. Pressure from all sides: addicted early adopters control the narrative, constant news, CEOs "whiplashing" AI into orgs, companies that don't know how to ease up. "Damned if you do (drained), damned if you don't (left behind)."
- **Unrealistic standards.** Agentic building is addictive like a slot machine. Outliers (himself included: 40 years' experience, unlimited time and tokens) post about 40-hour nonstop sprints; employers conclude all employees could work that way. He takes responsibility for contributing to this.
- **Startups.** AI-native startups extract unsustainable effort for mostly weak ideas, set the tone, and push enterprises to copy the frenzy. Executives reframe it as a recruiting problem: find people "ripest for extraction".
- **$/hr.** From his Amazon days: you can't control pay (numerator) but you can control hours (denominator). Employees collectively have power; tell leadership about the AI vampire and negotiate how AI value is shared between company and employees.
- **What leaders should do.** Take burnout seriously (it can take someone out for a year). Most concrete fix: change expectations about the length of the human workday. AI turns everyone into a "Jeff Bezos" who only handles hard decisions, summaries and problem-solving, which he can sustain only in short bursts.
- **Proposal.** The new workday should be 3–4 hours of this kind of work, for everyone, possibly within 8 hours spent with people. "Give people unlimited tokens, but only let people stare at reports and make decisions for short stretches." Individuals should step away from AI daily.

## Key quotes
1. "Being in the same room with AI is draining people." (Intro)
2. "With a 10x boost, if you give an engineer Claude Code, then once they're fluent, their work stream will produce nine additional engineers' worth of value." (10x Productivity is Real)
3. "We're all setting unrealistic standards for everyone else." (Unrealistic Beauty Standards)
4. "So I guess what I'm trying to say is, the new workday should be three to four hours." (A Cozy Town With Nap Pods)
5. "Assume that exhaustion is the norm. Building things with AI takes a lot of human energy." (A Cozy Town With Nap Pods)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 11: protect human attention (bounded digests, small PRs) | Argues human decision energy is the scarce resource and is being over-extracted; recommends limiting daily decision-heavy agent work | ✅ consistent (adds a human-sustainability angle) |
| F-002 row on critiques of unattended factories / junior learning | Different critique: burnout of *experienced* humans orchestrating agents, not junior learning | New topic |

## Relevance to our framework
- **Human hours (primary):** argues for designing the human-hours mode around a **bounded decision budget** (e.g., a few hours of review/decision windows per day) rather than continuous agent babysitting. Autonomous agents should batch questions into those windows instead of interrupting.
- **24/7 factory:** the always-on factory should not turn into always-on humans; escalations outside agreed windows need a clear on-call rule, otherwise "agents worked weekends" (S-067) becomes "humans reviewed weekends".
- **Consulting method:** when selling productivity gains, include an explicit stance on how gains are shared and on sustainable pace; client adoption can fail through burnout as well as through quality.
- **Caveat:** opinion essay; the 10× figure is used for argument, and his own working pattern is admittedly unrepresentative.
