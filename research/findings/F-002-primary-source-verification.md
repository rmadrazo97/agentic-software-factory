# F-002: What the primary sources confirmed and corrected

> **Finding** · **ID:** F-002 · **Status:** stable · **Date:** 2026-11-29
> **Question:** How accurate are the AI-generated research documents (S-045 to S-056) when checked against the primary sources?
> **Sources:** all primary records S-001 to S-044 · **Feeds:** every design doc that quotes a number or attribution

## Conclusion

Every cited source exists (none 🔴). The **architectural conclusions hold**, but many **specific numbers, attributions and stories were wrong or overstated** in the AI-generated documents. Rule going forward: **quote numbers only from primary records or from this finding.**

## 1. Items that were referenced but not captured (now resolved)

All eight were found in the primary sources ([sources/](../sources/)):

| Item | Result | Record |
|---|---|---|
| Horthy's **12 Rules** | No written list exists. The talk numbers only 2 rules; 11 clear practices were reconstructed from the transcript and the 12th is ambiguous | [talks/horthy-12-rules…](../sources/talks/horthy-12-rules-software-factory.md) |
| **StrongDM NLSpecs** + digital twins | Captured. Attractor is a DOT-graph pipeline runner (with optional human gates). Digital-twin/holdout scenario validation is a *separate* technique | [guides/strongdm-attractor…](../sources/articles/strongdm-attractor-nlspecs-and-software-factory.md) |
| Anthropic **long-running harness** | Captured. State lives in `feature_list.json`, `init.sh` and `claude-progress.txt` (no `prd.json`) | [posts/anthropic-effective-harnesses…](../sources/articles/anthropic-effective-harnesses-long-running-agents.md) |
| **5-level maturity model** | It's **Cortex's**, not Arize's; levels captured in [STATUS §1](../STATUS.md) row 12 | [talks/cortex-five-levels…](../sources/talks/cortex-five-levels-enterprise-ai-software-factory.md) |
| **Uber cost equation** | Captured (6 multiplicative terms) | [posts/uber…](../sources/articles/uber-efficient-software-factory.md) |
| Osmani's **`approvals.yml`** | Confirmed; the config files are optional, not "required" | [guides/addy-osmani-practical-guide…](../sources/articles/addy-osmani-practical-guide-to-shipping-with-claude-code.md) |
| **Mastra Factory**, **software-factory-26** | Both exist and are open source (Apache-2.0 / MIT) | [platforms/](../sources/platforms/) |
| OpenAI **harness engineering** | Captured | [posts/openai-harness-engineering](../sources/articles/openai-harness-engineering.md) |

---

## 2. Confirmed and corrected claims

All 44 source records were found (none 🔴). The **architectural conclusions of our synthesis hold**. Many **specific claims and numbers in the original research documents were wrong**. Use the corrected versions below in any client-facing material.

### 2.1 Headline metrics

| Claim in our research | Verdict | What the primary source says |
|---|---|---|
| Stripe: 9,000 agent PRs/week | ✅ | Confirmed in a StripeDev talk (~20% of Stripe's PRs). The blog series gives 1,000 → 1,300/week |
| Cognition: 40x merged PRs with 2.7x engineers | ✅ | Confirmed. "40–50 PRs/day" happened only on some days; "fully unattended" overstates it |
| Warp: −63% cost per PR | ⚠️ | Not from the talk. A Warp blog shows $80 → $30 per PR, mainly from switching models |
| Warp: "93% at $2 vs 95% at $6 per PR" | ⚠️ | These are per benchmark *trial* scored by an LLM judge, not per PR |
| Warp: observer caught 37 failures | ✅ | Confirmed |
| Warp: automates 20–30% of its own PRs | ⚠️ | Warp says "about 30% of tasks" |
| Uber: >70% of PRs, 3,600+ skills, 30K runs/day | ✅ | Confirmed. Graph grounding cuts *requests per turn*, not payload size |
| OpenAI: ~1M LOC by 3 engineers, in production | ⚠️ | ~1M LOC in an internal beta (not production); team grew from 3 to 7 |
| Spotify: 1,000 PRs / 10 days (was 3 months) | ✅ | Confirmed |
| Ramp: 30% → 50%+ of PRs | ✅ | Confirmed; latest figure is 74–75% |
| Ramp: 100+ vulnerabilities fixed "in a single pass", critical IDOR | ⚠️ | "Nearly 100" issues over ~6 days; IDOR was a targeted class, not stated as critical |
| Ronacher: P90 2.5 → 14 min; 120–190 prompts/day; 10–15 maintainable repos | ✅ | Confirmed (2.4 → 14 min; 141 repos started vs. ~10–15 maintained) |
| StrongDM: $1,000/day per engineer | ⚠️ | A stated *heuristic*, not measured spend. Willison critiques it at ~$20k/month |
| arXiv study: 40 CI-modifying PRs, 7 "weakened security checks", unsupervised | ⚠️ | 40 of 58 CI-workflow PRs is confirmed. 7 "loosened checks" (rated by LLMs), not specifically security. Factories kept **human approval** (534/541 PRs). Authors found **no evidence of intentional gaming** |
| SlopCodeBench: 200+ rules, by "Gabe Waransky" | ⚠️ | 137 rules; authors Gabriel **Orlanski** et al. (UW–Madison). The 15% / 16.3% scores are only in the talk |
| Stripe: $0.04–0.09 per container run | ❌ | Not in any Stripe source |
| 8090 costs $1M+/year | ❌ | Not found; published price is $200/seat/month plus usage |

### 2.2 Corrected stories and concepts

| Topic | What our docs said | What's actually true |
|---|---|---|
| **Spotify and the LLM judge** | Spotify replaced a costly, non-deterministic LLM judge with linters/ArchUnit | Deterministic verifiers came **first**; an LLM judge was added on top (vetoed ~25% of sessions), then later **removed for being too rigid** and replaced by prompt verification steps plus code/tests. Nothing about cost or ArchUnit. **Lesson for us: deterministic gates first; model review is advisory, not a hard gate** |
| Stripe Orbit | Successor to Minions | A web app that *launches* Minions |
| Stripe `TEST.md` | Deterministic test execution | Agentic testing *guidance* |
| Stanford CodeX | Research paper proving reward hacking | A blog commentary (Eran Kahana); the `return true` anecdote is StrongDM's own; "reward hacking" is never used |
| "Attractor postmortem" | A postmortem exposing reward hacking | **Doesn't exist** |
| Anthropic long-running harness | By Boris Cherny, 2026; uses `prd.json`; "eliminated" premature victory | By **Justin Young, Nov 2025**; uses `feature_list.json`; "reduced", not eliminated |
| Boris Cherny's X post | Source for role-splitting and state machines | Only a general point about self-verification loops |
| Comprehension debt | Coined by Osmani and "Jeremy Twei" | Osmani; "Jeremy Twei" doesn't appear anywhere |
| Langfuse loop | Includes AST linters, observation hierarchy, "3–5 instances" rule | None of these are in the source. **"Grok Bot" is real** (our earlier "artifact" flag was wrong) |
| beamnxw four-layer stack | Empirical trace evidence | A conceptual explainer with no data |
| Ronacher | Created Pi; classifier "Jeff"; "Cloudflare's triage pipeline"; code mode cuts tokens "by orders of magnitude" | Pi was created by **Mario Zechner**; classifier is **"Jev"** ("Jeff" is an auto-caption error). He credits Cloudflare only with the **Code Mode idea**. His example is a classifier routing **3,000 support requests** in a code-mode workflow, saving hours; he gives **no token figures** |
| Warp `roles/*.yaml` | Warp versions roles as YAML | Not in any Warp source; Warp uses `factory.yaml` with agent, scorer and runner files |
| "AI Software Factory Deep Dive" (Lloyd) | A Warp talk by Zach Lloyd | It is **your own Gemini chat**, not a public source (confirmed by your original source list). Not yet shared with us |
| 5-level maturity model | Arize's | **Cortex's** |
| IBM + AWS "production cages" | One joint deep dive on VPCs and tool-call governance | Two separate talks; "production cage" is only Chambers's title; VPCs and tool governance not covered |
| Collison (Stripe) | Rollout of Claude Code at Stripe | Rollout details come from Anthropic's customer story (Scott MacVicar); Stripe runs six assistants |
| "Control inputs; junior learning erodes" (Maddalone) | Maddalone's critique | From DevSecOps.fm #113; Maddalone argues juniors will *lead* |
| Tessl architecture talk | Tessl | Alex Gavrilescu (Funstage) at AI DevCon NYC |

### 2.3 Platform comparison corrections

| Platform | Correction |
|---|---|
| Cursor | ZDR **is** documented; audit logs stream to Splunk, Sumo Logic, Chronicle and others |
| Factory.ai | ZDR is a Business-plan feature; SIEM only via OTel export |
| Devin | The agent "brain" always runs in Cognition's cloud, even in dedicated VPC deployments |
| Warp | "Sovereignty" is partial: self-hosted workers are Enterprise-only; Warp hosts the control plane; the terminal client is AGPL open source |
| GitHub | Coding agent is now "Copilot cloud agent"; Agent HQ dates from Oct 2025; `gh aw` GA Oct 2026; GitHub-hosted repos only |
| Mastra Factory | Exists, Apache-2.0 (except `ee/`); strong build-vs-adopt candidate |
| Chipagosfinest/software-factory | A research corpus plus a partial prototype; GitHub agent features are only a *future* path |
| software-factory-26 | Owner kore4lyf (MIT). The "JS guard" blocks writes to skill folders; it is not a sandbox guard |

### 2.4 Duplication
The living quality spec and daily sweep appear in **three** deep-dive documents. [F-001](F-001-factory-synthesis.md) is the de-duplicated view.
