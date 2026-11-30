# How to build a knowledge factory (X post + X article by Harrison Chase, LangChain)

> **Source record**
> - **ID:** S-517
> - **Author / org:** Harrison Chase (@hwchase17), co-founder and CEO of LangChain
> - **Type:** social post (X post linking an X article)
> - **Date:** 2026-11-21
> - **URL:** https://x.com/hwchase17/status/2124181216719151585 (article: https://x.com/i/article/2124180107669766144), read via https://api.fxtwitter.com/hwchase17/status/2124181216719151585
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read: post text, every text block of the article, its link targets, and the three embedded diagrams (knowledge pieces, factory loop, revenue-report example). At retrieval: about 1.01 million views, 4,105 likes, 12,109 bookmarks, 318 replies (replies not read)
> - **Cited in:** —
> - **Agenda:** Q2, Q22, Q25
> - **Content policy:** notes only (copyrighted)

## Summary
Chase argues that what keeps AI from working inside a company is not the model and not "more context" but **knowledge**: the tacit, scattered understanding of how the company works that its best employees carry in their heads. He proposes a **knowledge factory**, a system that collects, curates and maintains that knowledge so it can be handed to agents as context. It mirrors the software-factory idea (the best people build the system, agents do the work) and is applied to general knowledge work: GTM, content, reports. Knowledge comes in three pieces (skills, domain knowledge, data access guidance), and the factory has three parts: **agents that flag missing or wrong knowledge** while working, a **background curator agent** on a cadence that reads flags, traces and raw sources and updates the knowledge, and **storage**, which he calls both the least important and the least explored part. LangChain runs this for its internal GTM and content-studio agents, and LangSmith Engine keeps one per agent. It matters to us because our context design already makes the same bet (knowledge in files, learned through use) but draws the safety lines differently.

## Detailed notes

### Post
- All LangChain's agents (internal GTM and content agents, LangSmith Engine) have "a learning loop with similar pieces"; the article describes what makes up a "knowledge factory".

### Intro
- The missing piece is better knowledge: how the company works, its operating standards, where data is stored and how it is accessed.
- Efficient employees hold this knowledge, often tacit, implicit, scattered across heads and documents.
- A company must collect, curate and maintain a representation of it to pass to agents; the system that does this is the knowledge factory.
- Built at LangChain for the internal GTM and content-studio agents; LangSmith Engine ("our agent that runs over traces and suggests fixes") maintains a knowledge factory per agent.

### Context vs knowledge
- **Context** is what an agent has available when doing a task.
- **Knowledge** is the reusable understanding maintained so the agent does the task correctly: what a metric means, which source to trust, how a situation is handled. Sometimes written, often not.
- Knowledge is one form of context but should not be the only one: data already stored reliably elsewhere is passed directly (see data access below).

### From software factory to knowledge factory
- Software factories: the best engineers build the factory (systems) so everyone builds software more efficiently; agents do the building.
- Knowledge work follows: agents can make presentations, launch videos and do outbound, but need the tacit knowledge. Invest in the knowledge and, more importantly, in a factory to collect, curate and maintain it.

### The pieces of knowledge
1. **Skills: how to do the work.** Procedures, instructions and scripts for doing tasks the company's way. Often never written down (passed coworker to coworker); write them down.
2. **Domain knowledge: how the business works.** Definitions, policies and facts about products, customers, competitors, organisation. Rarely goes stale; often written down but incomplete or wrong because there is so much of it.
3. **Data access guidance: where to get current information.** A good data strategy (warehouse) is the foundation. If the source of truth is complete and current, do not keep a copy; maintain clear instructions on what data lives where and how to query it.

### The pieces of the factory (diagram: agents → flags and traces → curator ← raw sources; curator → knowledge store → agents as context)
- **Do not maintain knowledge manually**: "herculean". Build a system.
- **A way for agents to flag missing knowledge.** When an agent cannot find information, or finds it wrong, it flags it. Give it a tool that at minimum reports what is wrong and optionally suggests the correct update.
- **The curator agent.** Not manual upkeep (too much work), and **not the agents that use the knowledge**: they are good at flagging but fixing needs deep understanding of the knowledge and the other data sources, and agents pursuing their own goals would make the knowledge "unruly and full of contradictions". A curator runs in the background on a cadence and has access to: all raw sources where knowledge is scattered (Notion, Slack), **agent traces** (to see how people use agents and codify that into skills), and the flags.
- **Storage.** Least important in one sense: skills format in GitHub, one Notion file, OKF in LangSmith Context Hub, a Neo4j graph; the curator can handle any. Least explored in another: the industry converged on skills for procedural memory; for semantic memory a different standard will likely emerge ("OKF?"). Early, so do not be prescriptive or over-complicate the format.

### Putting it together (worked example: a revenue report)
- Base context: raw revenue numbers in BigQuery and Salesforce.
- Knowledge: a report-style skill (GitHub, standard skills format); long-duration knowledge such as how ARR is calculated (company wiki); data access skills for BigQuery and Salesforce (Context Hub).
- The agent notices a renamed BigQuery column, works around it, and **flags it with a suggested column name**.
- The finance lead then works synchronously with the agent on formatting and tells it about a new header required on all LangChain documents.
- **That night** the curator reads the flag and the trace of that exchange and updates two skills (new column for data fetching, new header for report drafting).

### Conclusion
- The goal is not to document everything before agents start; it is a system where doing the work reveals missing knowledge and closing gaps improves future work. Start with one recurring workflow, inspect where agents struggle, close that loop.
- LangChain is working with a few customers on this (sales invitation at the end).

### Links in the article (followed in S-518 to S-522)
Context engineering post; GTM agent post (S-519); design-agent post; LangSmith Engine page; Managed Deep Agents schedules docs (S-518); LangSmith observability; Deep Agents skills docs; Open Knowledge Format repo (S-520); Context Hub post and memory post (S-518); company-harness post (S-519).

## Key quotes
1. (Intro) "the missing bit is not better models, it's not just more context - it's better knowledge."
2. (Context vs knowledge) "A knowledge factory turns scattered documents and experience into knowledge that can become context for future work."
3. (Curator) "Asking agents - who are mainly trying to accomplish their own goals - to properly update and maintain this knowledge will cause it to become unruly and full of contradictions."
4. (Storage) "As an industry, we've converged on skills for "procedural memory"."
5. (Conclusion) "build a system where doing the work reveals what knowledge is missing, and resolving those gaps makes future work better."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Context design: "Facts go in context; steps go in skills" | Same split: skills (how to do work) vs domain knowledge and data access guidance | ✅ confirmed (same shape) |
| Context design: a run that finds context missing or wrong raises a gap | Agents get a tool to flag missing or wrong knowledge, optionally with a suggested fix | ✅ confirmed |
| Context design, scheduled review: `core:context-review` "never reads another run's text" (invariant 4) | The curator reads agent traces and raw Notion/Slack sources | ⚠️ differs (deliberate on our side) |
| Context design, "In the pull request": the corrected run itself adds the lesson | Using agents should flag, not fix; a separate curator fixes | ⚠️ differs in who writes; ours is human-merged |
| Security: "No shared memory store outside git" | Storage is format-agnostic (GitHub, Notion, Context Hub, Neo4j) | ⚠️ differs: ours fixes git |

## Relevance to our framework
Per concept, against the closed designs (evidence in S-518 to S-522):

| # | Concept | Our coverage | Where |
|---|---|---|---|
| 1 | Context vs knowledge (reusable understanding, maintained) | **Covered**, named differently: our "context" is his "knowledge"; the run's brief and code are his "context" | Context, Summary and Shared context |
| 2 | Skills as procedural knowledge | **Covered** | Factory-as-code rule 5 (plain Agent Skills); Context, "steps go in skills" |
| 3 | Domain knowledge | **Covered** | Context, Shared context (`glossary.md`, `system-map.md`, `decisions/`) |
| 4 | Data access guidance, no copy of data | **Covered** for the file; **partly** for use: our runs never query a client database (identity 5), his agents query live | Context, Data context (`context/data/<source>.md`, metrics as named SQL) |
| 5 | Agents flag missing/wrong knowledge with a suggested fix | **Covered** | Context, How context learns ("Raised gap"); agent-requests (`raise`, optional patch on factory-change proposals) |
| 6 | Background curator on a cadence | **Partly**: `core:context-review` on a `schedule` lane proposes refreshes and removals, but from service numbers only; gaps go to a person as ordinary work, not to the curator | Context, How context learns ("Scheduled review") |
| 7 | Curator reads agent traces and human corrections | **Partly, by design**: a corrected run adds its own one-line lesson in its own PR; reading other runs' traces is refused (context invariant 4; telemetry: spans hold no text) | Context, How context learns; Telemetry, Service vs skill |
| 8 | Curator reads raw sources (Notion, Slack) | **Missing, by design**: `ask` and the review lane read only git; signals stay in client tools as evidence | Context, Asking (rule 2); Signals, Summary |
| 9 | Users of knowledge flag; only the curator edits | **Partly**: our in-PR lesson lets the working agent edit; a human merge certifies and the never-auto-merge list covers `context/**` | Context, "In the pull request"; factory-as-code, never-auto-merge paths |
| 10 | Storage agnostic; semantic-memory standard unsettled (OKF) | **Covered** (Markdown in git); OKF provenance/staleness frontmatter **missing** | Context, Shared context; candidate: S-520 |
| 11 | Start with one recurring workflow; work reveals gaps | **Covered** | Context, Defaults per size (Solo: in-PR and raised gaps only) |
| 12 | Knowledge factory for non-engineering work (GTM, content) | **Missing (out of scope)**: our lanes produce code; `ask` is the only non-engineer knowledge surface | Context, Asking; value 7 |

- **(a) Pattern:** use → flag → nightly curator → reviewed knowledge update; three knowledge kinds; storage-agnostic.
- **(b) Lightest adoption:** no new component. Let `core:context-review` also read **accepted context-gap items** (fixed fields and the suggested patch, as data) as one more input, and open one pull request per night that merges several gaps, so the curator is the only writer of shared context while the in-PR lesson stays limited to the run's own narrowest `AGENTS.md`.
- **(c) Values:** serves *thin by default* and *borrow proven parts* (files, git, schedule lane), *the client owns it* (knowledge in the client's git), *protect human attention* (one batched pull request per cadence). Strains *safe by structure* if the curator reads raw traces, Slack or Notion text (poisoned memory, S-339) and *seams, not vendors* if the store is a vendor hub; our design keeps both out.
