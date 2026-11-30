# How We Achieved 100% Adoption of AI Coding Agents

> **Source record**
> - **ID:** S-122
> - **Author / org:** Julia Enthoven (Kapwing; writes as the company leader who ran the rollout and the training; title not stated in the post)
> - **Type:** article (company blog post)
> - **Date:** 2026-04-07
> - **URL:** https://www.kapwing.com/blog/how-we-achieved-100-adoption-of-ai-coding-agents/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (images not inspected)
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted)

## Summary
A first-hand account of a **~25-person startup (about a dozen engineers)** getting every employee, including the designer, sales lead, content writers and support reps, to commit code to production in Q1 2026. The interface that made this work for non-engineers was **chat plus a web task view, not a terminal**: people mention the coding agent in a Slack message, it runs a cloud task, posts back when done, and they review a summary, iterate and open the PR from a web view; a GitHub comment deploys the branch to a dev machine for testing; an engineer reviews before merge. Adoption stalled until leadership set an explicit goal, assigned each person a pre-scoped first story and ran live training. It is the clearest startup-size data point we have for "which interface non-engineers actually use".

## Detailed notes

### Context and motivation
- Kapwing: ~25 people, ~12 engineers; half the company had never opened a PR before January 2026.
- Goals: free engineers from low-complexity backlog (copy changes, internal tools); build AI fluency because the product serves creators who use AI; get non-technical staff to fix problems instead of assuming they go into a queue.

### Tools and interfaces
- **Primary agent:** OpenAI Codex, chosen by an engineering lead after evaluating options, accessed through a company-managed ChatGPT Enterprise organization that everyone was added to.
- **Slack:** mentioning Codex in a Slack message with enough context starts a task, linked from the message, and the agent posts when it finishes.
- **Web task view:** read a summary of changes, prompt follow-ups after testing, open/view the GitHub PR.
- **GitHub:** non-engineers were added to the repo "with appropriate permissions"; a one-line GitHub comment deploys a branch to a dev machine.
- **Issue tracker:** in March, Shortcut was connected so agents automatically pick up stories tagged for them.
- **Other:** ChatGPT's GitHub integration for asking questions about the code; browser dev tools taught so people can point at exact elements; Notion for internal how-to docs.
- Claude Code is also in use alongside Codex, which the author treats as a problem (inconsistent tooling, hard-to-attribute token costs) to resolve in Q2.

### Rollout phases
1. **Oct–Nov 2025:** one engineering lead owns the project and roadmap; ChatGPT Enterprise and Codex+Slack set up early November; QA leads and PMs get access first. Leaders "build in public": a dedicated Slack channel and Notion docs; the Head of Product posted requests and results and merged the first Codex PR to production by 12 November.
2. **February 2026:** adoption had stayed limited over the holidays, so an explicit Q1 goal was set. Everyone added to the repo; dev machines spun up for non-engineers.
3. **Mid-Feb to March:** training session; Shortcut integration; by 23 March the last two teammates had deployed to production.

### Training session content
- Mental model: the agent is good at precise, well-scoped changes and less reliable for ambiguous work or deep architecture decisions.
- The full PR workflow end to end: prompt, iterate, deploy to dev machine, test visually, get engineer review before merge.
- Prompting specifics: point to exact on-page elements and file or class names.
- A pre-vetted, scoped backlog story assigned to each participant in advance, for a quick win.
- Access and connection problems solved live in front of the group.

### Results
- Every employee committed code to production in Q1 2026; "nearly 108" PRs tagged with Codex in Q1.
- The quarterly three-day bug bash was dropped (estimated 36 engineering days per quarter saved); the QA manager finished the quarter in the top five by PRs, because bug-reproduction skills transfer to prompting.
- Production incidents in Q1 were lower than prior quarters; the author attributes this to existing review infrastructure and company scale.
- Engineers now spend more time reviewing PRs and on architecture; the career ladder is to be updated.

### What was hard
- Low adoption until there was an explicit goal.
- Local environment setup was the biggest friction for non-engineers (solved with the comment-triggered dev deploy).
- Ambiguous tasks; access issues; tool sprawl and cost attribution across two agents.
- No budget or per-seat cost figures are given.

## Key quotes
1. "every employee at Kapwing committed code to production"
2. "Codex is good at making precise, well-scoped changes, and less reliable when the task is ambiguous"
3. "deciding what to build, defining how to break problems into agent-sized tasks"
4. "Coding agents do not replace product-market fit."
5. "The cultural shift happened faster."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none: our docs make no claims about non-engineer interfaces or startup rollouts) | New topic for Q10 | — |

## Relevance to our framework
- **Company size.** Directly **startup (5–30)**. Shows that at this size the interaction model splits: engineers keep their CLI/IDE; everyone else uses **chat to start, a web/PR view to review, and a comment command to deploy a preview**. Governance is light: managed org account, repo permissions, engineer review before merge.
- **Build vs reuse.** Almost everything was reused (vendor Slack integration, vendor web task view, GitHub permissions, issue-tracker integration). The only custom piece was a comment-triggered dev-machine deploy. For us this argues that the chat adapter does not need its own UI for diffs: link to the PR and a preview environment instead.
- **License and neutrality.** Notes only. The rollout was tied to one vendor's managed org; the author's tool-sprawl pain (two agents, unattributable cost) is an argument *for* a vendor-neutral layer with one identity and one budget across harnesses.
- **Integration pattern.** Chat mention → intake item → cloud run → status posted to thread → PR + preview link → engineer review → merge. Plus enablement as a product feature: pre-scoped "first stories", a tracker label that auto-assigns agents, and a public channel where leaders build in public.
