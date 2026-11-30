# Deploying branches to GitHub.com (+ Using ChatOps to help Actions on-call engineers)

> **Source record**
> - **ID:** S-119
> - **Author / org:** Aman Gupta (@tmm1), GitHub Engineering blog; supplement by Yaswanth Anantharaju (@yaananth), GitHub Engineering blog
> - **Type:** article (two company engineering blog posts)
> - **Date:** 2015-06-02 (page shows "updated 2024-06-17"); supplement 2021-12-01 (updated 2024-07-23)
> - **URL:** https://github.blog/engineering/engineering-principles/deploying-branches-to-github-com/
>   - Supplement: https://github.blog/2021-12-01-using-chatops-to-help-actions-on-call-engineers/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both posts; screenshots of chat transcripts not inspected)
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted)

## Summary
The canonical first-hand description of ChatOps at GitHub, the company that coined the practice with its Hubot chat bot. Every production deploy is a chat command, run in specific rooms so the whole company sees it, and Hubot enforces the process: it refuses to deploy before CI passes, locks environments, queues people, and records deployments against the pull request. The 2021 supplement shows the same pattern a decade later in Slack, used to turn on-call playbooks into commands whose input and output the whole incident channel sees. Together they are the best-documented prior art for "a shared bot in chat that many employees drive, with the process enforced by the bot and the transcript as the audit trail", which is exactly the shape of our chat interfaces.

## Detailed notes

### Deploying branches (2015)
- **Workflow.** GitHub deploys from the pull-request branch and merges only after the change is confirmed in production; `master` is always deployable, and rollback is "deploy master". At the time engineers deployed several hundred times a week.
- **Everything through chat.** All deploys are Hubot commands, so people from development to support can see what is going to production. Deploys are also recorded through the GitHub Deployments API and show up on the pull request timeline. A command lists recent deploys.
- **Queue.** In busy periods people join a per-environment queue through chat, see who is ahead of them and leave it.
- **Guards enforced by the bot.**
  - No deploy until CI has run, and none if required builds failed.
  - If the branch is behind `master`, Hubot merges `master` in first.
  - Deploys must be run from the designated chat rooms, so they are visible.
  - A forced variant overrides the guards and is described as rare, for emergencies.
- **Locks.** A deployed branch locks the environment; merging unlocks it and Hubot pings the next person in the queue. Anyone can lock production during an outage or attack.
- **Environments.** Several staff-only staging environments, plus an auto-pruned per-branch "branch-lab" sandbox with a shareable URL; a chat command lists environments and their lock state. Partial deploys to a subset of hosts allow staged rollouts.
- **Context at deploy time.** Hubot shows recent exceptions, the last deployer and monitoring links.
- **Policy.** Engineers may not merge a PR that has not been verified in production.
- **Claimed benefits.** Low training cost because everyone learns by watching the transcript; company-wide visibility; small, frequent, low-risk changes; the same chat workflow was reused for DNS, monitoring, package installs and desktop app releases.

### Using ChatOps for on-call (2021)
- The Actions team codified recurring incident-investigation steps into Hubot commands in Slack: analysing a failing run from its URL without opening the customer's private repo, generating a prepared log query for an error, searching only team-relevant repos and docs, and a database health check that compares metrics with history (interquartile range) and suggests mitigations.
- **Why chat:** teammates see what was run and what came back, which supports collaboration during incidents.
- **Access:** the bot holds the database and telemetry access, so the on-call engineer does not need to be provisioned with it; the post calls the commands secure but does not describe the authorization model.
- Framing: commands become a "living incident playbook" that domain experts write and on-call engineers extend; long static playbooks are hard to follow under pressure.

## Key quotes
1. 2015, deploy guards: "Hubot won’t let us deploy a branch until continuous integration tests have run."
2. 2015, locks: "As soon as a branch is deployed, Hubot locks the environment so no other branches can be deployed to it."
3. 2015, conclusion: "Our deployment chatops and workflows work so well that we use them for everything in the company."
4. 2021: "teammates can see what you ran and see the results if the commands are invoked from Slack"
5. 2021: "ChatOps can become a sort of living incident playbook"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none: our docs make no claims about ChatOps or chat-driven deploys) | New topic for Q10 | — |

## Relevance to our framework
- **Company size.** The pattern is proven at GitHub's own scale (hundreds of engineers) and scales down cleanly; it is most valuable from **startup (5–30)** upward, where several people share one deploy path and visibility matters. A solo founder gains little from the visibility but still benefits from bot-enforced guards.
- **Build vs reuse.** We should not rebuild Hubot. The lesson is about where policy lives: in the bot/orchestrator, not in people's discipline. Guards (CI green, branch up to date, environment lock, designated channel, explicit override verb) are a small set of checks our orchestrator already needs; the chat adapter only renders them. Deployment records belong in the VCS (deployments/PR timeline), not only in chat.
- **License and neutrality.** Notes only. The ideas are vendor-neutral (Hubot itself was MIT; we did not check its current maintenance status).
- **Integration pattern.** "Commands in public channels, bot holds the credentials, process enforced by the bot, transcript + VCS records as audit": maps directly to a Slack/Teams/Telegram adapter over the factory API. Two cautions for us: (1) a bot holding the credentials means the bot must check *who* asked (the 2021 post does not describe how), so identity mapping is still needed (see S-120, S-121); (2) chat transcripts are not a durable audit log on their own, so audit events must also go to our trace store.
