# Review B (thinness) — Customer Signals and Traceability v0

> 2026-11-29 · Reviewer B · Question: what is the smallest design that works?

## Verdict
The draft is already thin and points the right way: signals stay in the client's tools, the tracker key is the only thread, no new store. It can be thinner still. The smallest design is **one generalised invariant, one stamped trailer, one client-owned CI step, and a few lines of skill prose.** No new skill, no new component, no spec field.

## Cut
| Item | Why |
|---|---|
| `core:signal` skill (§1) | A pasted signal is a request with a quote and a link. Add a paragraph to the existing triage skill (F-008); do not ship a fourth intake skill. |
| Presidio "before any model call" (§2) | A new component to install, tune and patch, and it cannot hold: agents read tracker items through the doors, where the client's tools already put the text. Keep the cheap rule (link, don't copy). Offer redaction as opt-in for regulated clients, like OpenBao in identity. |
| "A model with no tools writes the brief" (§2) | Already covered: the run starts from the brief the human approved (agent requests, "Injection and taint"). How the brief is drafted is skill prose, not a design rule. |
| Dedupe and per-customer counts (§1) | Linear, Plain, Pylon do this. The triage skill reads the count; the factory computes nothing. Without such a tool, agent-requests dedupe ("suggest, a person merges") already applies. |
| OpenFastTrace (§3) | F-008 already links each scenario to its test. A second traceability scheme is weight. Drop it, do not list it as optional. |
| Lead-time metric as a design item (§4) | Tracker timestamps give it. One line in the heartbeat skill, if at all. |
| "Voters can be emailed" (§4) | The support tool's feature; not ours to specify. |
| PR "Request:" field as a separate mechanism (§3) | The service writes the PR; put the key in the same stamp. One mechanism, not two. |

## Merge with existing parts
- **Triage rule → agent-requests invariant 1.** Do not add a signals rule. Generalise the existing one: *an item not created or accepted by a member with a level starts no run.* It then covers agent-raised items, external agents (identity) and tool-created signal items, and closes the real hole: a support integration creating a tracker item that the `backlog` trigger would pick up.
- **`Refs:` trailer → identity invariant 9.** The service already stamps requester and agent on publish and drops agent-written trailers. Add the work-item key and run link to that stamp.
- **Released comment → deploy CI.** Identity already says "deploy is CI". One step in the onboarding PR, client-owned. Where the tracker does it natively (Linear and Jira release integrations), onboarding turns that on and adds no step.

## Keep
- Signals are evidence on a work item, in the client's tools.
- Customer text is data; never copied into git; link by URL.
- Released, not merged.
- A human replies to the customer in v1.

## Invariants truly needed
1. *(generalised, replaces agent-requests 1)* An item with no accepting member starts no run.
2. *(extends identity 9)* The service stamps the work-item key on every commit and pull request it publishes; a run with no work item publishes nothing.

Everything else is skill prose or the client's tooling. "Mark released" is not an invariant: if the CI step fails, nothing unsafe happens.

## Spec delta
**None.** No field, kind or trigger. Agreed with §5, minus the new skill.

## Open questions, answered thin
- *Items without a tracker:* every run has a work item (F-003), so the key always exists. No second trailer format.
- *CI job or service webhook:* CI job. The service gains no deploy knowledge.
- *Factory drafts the customer reply:* no. Revisit on client demand.
