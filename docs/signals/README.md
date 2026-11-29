# Customer Signals and Traceability

> Final design, 2026-11-29, from draft v0 and reviews A, B, C in `drafts/`. Research: Q27 (S-313 to S-332). Fits F-003, F-005 ("two truths"), F-006, F-008, F-013, [agent requests](../agent-requests/README.md) and the [factory-as-code spec](../factory-as-code/README.md).

## Summary
Customer signals (tickets, calls, feedback) stay in **the client's own tools**, which already attach a quote, source link and customer to a tracker item [S-313, S-315]. A signal is evidence on a work item, never an instruction. No new store, skill or spec field: one generalised invariant gates every item a member did not create, runs read only the approved brief, and git carries only an opaque key. One client-owned deploy step marks items released, and a person tells the customer.

## Service vs skill
**The service enforces** (ADR-0003) three invariants: the acceptance gate, what a run reads, and what it publishes.

**Skills and the client's tools do the rest.** The triage skill (F-008) gains one paragraph: a signal is a request with a quote and a link; read the count of distinct accounts shown on the tracker item; raise any change whose brief was drafted from customer text to approve-merge. Linking, dedupe, counts and the reply queue are the support tool's features. Onboarding sets a few tool options.

## Signals in
- Linear Customer Requests, Plain and Pylon link a thread to an issue [S-313, S-328]. Gong intake is Linear Enterprise only [S-313]; Sentry feedback carries the error, not the customer [S-317].
- With no such tool, a person pastes the signal into a request, which is then their request.
- The factory never reads the support tool. Its tokens are scoped per role, not per ticket [S-314], so no support-tool credential is registered for runs.

## The acceptance gate
An item created by a support integration, bot or customer is as attacker-writable as an agent-raised one [S-330, S-318]. The agent-requests invariant therefore becomes general (invariant 1 below).

- The member approves the **brief text itself** and becomes requester; their level sets the lane (F-005).
- This closes the `backlog` path for tool-created items.
- Event triggers (`alert`, `dependency-update` and the like) start from fixed event fields, not items; a customer message attached to an event is not passed on.
- An unknown author is a non-member: missing data fails closed.

## What a run reads
- A run's context is the approved brief, stored at approval. The tracker door gives a run keys, status and briefs, never descriptions, comments, quotes or attachments.
- Triage is the only step that reads raw item text, and the only run that starts before accept. It has no tools; its only output is a draft brief.
- A signal linked after approval adds a count and a link. A changed brief needs a new approval.
- A busy person can still approve a smuggled instruction. Two bounds remain: a person sees the diff (no auto-merge), and `areas[].maxTier` keeps sensitive paths such as billing at full review.

## Redaction
- **Default, built in:** the service masks fixed patterns (emails, phone numbers, card-like numbers, secrets) in the text triage reads and in the commit messages and pull-request text it publishes.
- **Opt-in:** Presidio in front of triage, as service configuration, for regulated clients [S-332].
- **Honest limits:** masking reduces leaks and guarantees nothing [S-332, S-331]. Patterns miss names. The real protection is that customer text stops at triage and git gets a key.

## Trace: request to commit
- On publish the service stamps `Refs: <tracker key>` and the run link on every commit, and puts the key in the pull-request title and body. It drops agent-written copies (identity, Attribution). A run with no work item publishes nothing.
- `Refs:` does not close the item [S-321, S-320]. Branches are named from the run, never from the item title.
- **Squash merges** build the subject from the title, so the key survives, as it does in a forge revert; the release step also falls back from commit to pull request [S-327].
- "Why does this code exist?" is `git log` → key → tracker item → quotes.
- **Nothing else reaches git:** no quote, quote link, customer name or call URL [S-314]. Onboarding turns off tracker linkbacks that copy the item description onto the pull request [S-322].

## Close the loop
Support tools react to an item being **completed or cancelled**, not to a label or comment [S-328, S-329]. So:
1. Merge moves the item to a started status, "Merged". Onboarding turns off close-on-merge.
2. On each **production** deploy, a client-owned CI step reads the keys in the deployed commits, comments "released in `<app>@<version>`" and completes the item [S-322, S-323]. Where the tracker does this natively (Linear Releases), onboarding turns that on instead.
3. The support thread moves to its close-the-loop queue and **a person replies**, per thread [S-328]. Cancelled items get a reply too.

- The comment says "released", never "fixed": flags, staged rollouts and app-store review delay what customers see.
- **Multi-app:** the step runs per app and reads only commits under that app's root. An item with pull requests in several apps gets comments only; a person completes it.
- **Rollback:** a revert, or a redeploy of an older version, comments "rolled back" and reopens the item.
- The step is not an invariant: its failure is safe. It lives in `.github/**` (always-human, added in the onboarding PR) with a CI tracker credential tied to the protected environment.
- The factory sends nothing to customers and drafts no replies. Onboarding turns off automatic voter emails [S-329].

## Dedupe, public repos and deletion
- The client's tool suggests links; a person confirms; a link is reversible [S-316]. The factory computes nothing.
- A wrong link must not tell customer B about customer A: replies are per thread, written by a person, and the released comment holds only key, app and version. Private items never merge.
- If any app repo is public, items that carry signals live in a private tracker. Onboarding checks this before the first lane starts.
- **GDPR deletion** happens in the client's tools, where the text lives. Git holds keys. Run-log text (briefs, masked triage input) expires after 30 days (our default); event rows hold no text ([telemetry](../telemetry/README.md), Retention). Residual: a name left in an approved brief can reach a commit message.
- The contract (DPA) names the model provider.

## Service invariants
1. A work item that no member with a level created starts no run except triage, on any trigger, until a member accepts its brief; its fix never auto-merges. *(Agent-requests 1 and 2 are this rule.)*
2. A run reads the approved brief, never raw item text. Triage alone reads raw text: before accept, with no tools, and its only output is a draft brief.
3. The service stamps the work-item key and run link on what it publishes, and masks fixed patterns in commit messages and pull-request text. A run with no work item publishes nothing. *(Extends identity 9. [Context](../context/README.md) 3 widens the same mask to `ask` replies, stored questions, raised gaps and agent-added context lines; `ask` has no work item and publishes nothing.)*

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Signals in | Founder pastes into a request; private tracker | Support tool linked to tracker | Same, plus call intake if they have it |
| Accepts briefs | Founder | Product or support owner | Code owners |
| Redaction | Built-in mask | Built-in mask | Presidio if regulated |
| Dedupe | By hand | Tool suggests, person confirms | Same |
| Released mark | One app, production deploy | Per app | Per app; tracker-native releases where available |
| Customer reply | Founder | Support owner, from the queue | Support team, from the queue |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| "Spec delta: none" | A, B | No field; three invariant lines in the spec | Only the service can gate and stamp; no manifest surface |
| Gate bypass via `backlog`, `alert` | A, B, C | Generalise the agent-requests invariant to every non-member item | One rule, not a new one |
| Auto-merge for signal fixes | A, C | Never, for non-member items; skill raises pasted-signal briefs | Same threat as agent-raised text |
| Raw quotes reach runs | A, C | Runs read only the approved brief | Safety; also makes redaction a second layer |
| Tool-less brief model | A, B | Kept, as part of invariant 2 | Overrides B: triage is the one reader of raw text |
| Presidio at intake | A, B, C | Built-in pattern mask by default; Presidio opt-in | No component to operate; honest about misses |
| `core:signal` skill | B | Cut; a paragraph in triage | A pasted signal is a request |
| "Request:" field with quote link | B, C | Key in title and body; no quote link | One stamp; nothing personal in git |
| Block commits that name a customer | C | Mask patterns in published text; no name list | A name list is a new store |
| Squash drops trailers | A, C | Key in the title; release step falls back to the pull request | Uses forge defaults |
| "Released" label does not trigger tools | A | Merge → "Merged"; deploy step completes the item | Tools react to completed [S-328] |
| Wrong app, rollback, flags | C | Per app, production only; reverts reopen; "released", not "fixed" | Thin; a person still replies |
| Voter emails | A, B, C | Off at onboarding | Draft forbade them yet cited them |
| Public repo, GDPR | C | Private tracker; deletion in the client's tools; logs expire | Git cannot forget |
| Dedupe, counts, lead time, OpenFastTrace | A, B | The client's tools; OpenFastTrace dropped | F-008 already links scenarios to tests |
| CI job or webhook | B, C | Client-owned CI job | The service learns nothing about deploys |
| Misread S-315, S-318, S-325, S-321 | A | Corrected | S-316 alone supports "AI proposes, person verifies" |

## Owner questions
None open: all three were closed on 2026-11-29 in the [decision log](../decisions/README.md), round 2, items 20 to 22.
