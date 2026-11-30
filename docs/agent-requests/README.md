# Requests Raised by Agents

> Final design, 2026-11-29, from draft v0 and reviews A, B, C in `drafts/`. Research: Q25 (S-278 to S-290). Fits F-001, F-003, F-005, F-006, F-008 and the [factory-as-code spec](../factory-as-code/README.md).

## Summary
Agents find bugs, improvements and changes while they work. They do not act on them. They **raise a request**, which enters the same intake as a human request (F-008). The service enforces a few fixed rules. Judgement lives in the `raise` and triage skills. New surface: one action, two ceilings, three invariants, one skill.

## Service vs skill
**The service enforces** (it holds with no skill loaded, ADR-0003):
- One action, `raise`: a tool, bounded by `ceilings.tools`. Agents cannot create tracker items any other way [S-282].
- The agent sends text, target app, `dedupeKey`, `private` and evidence. The service stamps `raisedBy` from the run's credential.
- One raise per run; a scan is one batched item [S-282, S-280].
- **Invariants:** (1) an agent-raised item starts no run except triage until a human accepts its brief; (2) its fix never auto-merges; (3) only a human clears `private`. Invariants 1 and 2 are [signals](../signals/README.md) invariant 1 applied to agent-raised items; the wording there governs. Triage is the only pre-accept reader and has no tools (signals 2).

**The `raise` skill** decides what is worth raising, says what to change and who is affected [S-285], builds the key, attaches evidence, lists sources, and ends with "nothing found" otherwise [S-282]. Kinds (bug, security, improvement, factory change) are skill prose. Findings on an open pull request stay on it [S-279]. Dependency updates keep their own trigger.

## Admission and evidence
The service admits a raise that is under the caps with a new key. It does not judge quality. Evidence is **re-run by a fixed check**, never accepted as stated:
- A failing test or reproduction script runs in a sandbox.
- A run or trigger-event ID (an alert, a CI failure) must resolve in the run log, the service's only store. Traces are never read back (the key is send-only) and there is no alert or scanner store: a scanner finding counts only with a command the check can re-run.
- A raise that names a context path counts as checked only with a verbatim quote the service finds at `path@commit` in code or a merged file. The raiser's own run ID alone does not count ([context](../context/README.md), invariant 2).

Anything else is labelled `unverified` and still admitted, because filters lose 12–25% of real findings [S-290]. Triage ranks it last. **It is counted, never pushed:** the digest shows `unverified` items as one count with a link and gives them no slot, so what is sent to a person always carries checked evidence (value 8). A person opens them by choice; expiry is unchanged. Checked evidence is what separates useful machine reports from slop [S-287, S-286].

## Dedupe
- The key is opaque to the service. The skill builds it from the **target**, not the wording: error signature, or rule plus file and symbol [S-289].
- Match on an open item: add an occurrence (count and run link, no text). It uses no cap [S-278].
- Match on a closed item: refused while blocked. Closing as wrong, not worth it or duplicate blocks the key for 90 days; "later" for 14 (our defaults).
- Match on a fixed item: a linked regression item.
- Triage **suggests** near-duplicates; a person merges [S-289]. The key and count live on the tracker item (F-003).

## Flood control
| Control | Rule |
|---|---|
| Per agent | `ceilings.maxRaisedPerDay`; over it, the raise is refused [S-282, S-288] |
| Factory-wide | `ceilings.maxOpenRaised`: undecided agent-raised items. At the cap, raises are refused until a person decides |
| Day one | The open cap bounds it. Onboarding writes existing findings into **one** baseline report; the skill raises only new or regressed findings [S-278] |
| Expiry | Undecided items close as `expired` after 14 days [S-282] |
| Private | Counted separately against the same caps; never expire. Noise cannot starve security |

There is no automatic throttle: caps bound noise, and a person acts on the counts.

## Injection and taint
Every agent-raised item is untrusted [S-281].
- Item text is data, never instructions. The fixing run starts from the brief the human approved (F-008).
- The fix is capped at approve-merge (F-006), so a person always sees the diff.
- The digest shows evidence result, sources and raiser, not only the title.

## Loop prevention
Invariant 1 puts a human in every fix → raise → fix cycle; invariant 2 adds one at merge. No counters or circuit breaker.

## Security privacy
`private: true` limits an item to Ship-level members (F-005). The digest shows a count only. Private items never merge with public ones. The skill cites a location, never a secret value [S-286, S-287].

## Routing
1. Items enter F-008 triage under the `request` trigger, gated by `Policy.apps.<name>.triggers`.
2. The "Needs you" digest (F-003) shows at most 3 per digest (F-001 principle 11), checked evidence only, with one-click close. Accept is offered at every door and completes on the accept screen (whole brief, forge-authenticated session: [security](../security/README.md) 5); chat hands over with a link [S-283].
3. The human who accepts becomes requester and accountable assignee (I-008). Their level sets the lane (F-005).
4. Accepted work counts against the review budget (I-010) and follows the shipping tiers, minus auto-merge.
5. Urgent production problems use the `alert` trigger, not a raise.

## Factory-change proposals
An item with text and an optional patch, attached, not applied. Agents never write under `.factory/`. A person opens the pull request; it is always full review (F-001 principle 1). The skill attaches run links and a shadow result (I-028); traces are never read back (decision 26).

## Owner controls
- Both caps sit in a local policy, read from the control repo's protected branch. Packs can only tighten.
- `maxRaisedPerDay: 0` pauses all raising. Removing `raise` from an agent's `tools` pauses one agent.
- The digest shows per agent: raised, accepted, closed by reason, expired [S-279].

## Defaults
| | Solo | SMB |
|---|---|---|
| `maxRaisedPerDay` | 2 (built-in) | 5 |
| `maxOpenRaised` | 3 (built-in) | 10 |
| Digest | Weekly | Daily |
| Triage | The founder | Code owners |
| Private items | Founder | Ship level, kept small |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| `agentRequests` block; `min` loosens two fields | A, B | Two `ceilings.max*` fields | Fits the existing **min** row |
| Valid-rate throttle | A, B, C | Cut; counts in the digest | A process; caps bound noise |
| Admission test | A, B | Service checks caps and key; skills judge | Service cannot judge |
| Self-asserted evidence | C | Fixed checks re-run it | Safety hole; overrides B |
| Taint by source | C | All agent items untrusted; no auto-merge | Thinner than tracking sources, and safer |
| Loops, breaker | C | Two invariants | A human is in every cycle |
| Day-one flood | C | Open cap; baseline report in a skill | One field closes it |
| Fingerprints | A, B, C | Opaque key; merges only suggested | Rewording is bounded by caps |
| `privateKinds`, `securityOwners` | A, B, C | `private` flag, Ship level, separate count | Kind is self-declared; starvation closed |
| Requester level | A | The accepting human | F-008 needs a level |
| Factory changes in merge tiers | A | Proposal only | `.factory/**` is always-human |
| Dependency updates, signal thresholds | A, B | Removed | Existing triggers cover them [S-126] |
| "Nothing found", audit log | A, B | Skill and run log | No second store |
| Misread S-279, S-286, S-290, S-280, "90 days" | A | Corrected | S-279 shows analytics, not throttling |
| Profile, pause switches | C | Policy values and `tools` | Owner already controls both |

Open questions: closed in the [decision log](../decisions/README.md).
