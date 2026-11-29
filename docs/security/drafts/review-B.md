# Review B (thinness) — Security and Isolation v0

**Verdict:** the draft says it itself: "most of this already exists". The smallest design is **one page**: the threat paragraph, the blast-radius table (§2) as an index into other documents, and two additions. The rest is a reference, a deployment default or a skill. Target: 400 words, no new component.

## Cut
| Item | Why | Where it goes |
|---|---|---|
| Falco (§6) | A new daemon, against "architectural, not detection". The proxy log and run log already sit outside the sandbox | Opt-in for the `k8s` adapter; one line |
| Tamper signal → kill switch | New glue software. The kill switch exists (identity, runtime) | Reference only |
| Security lane (§6) | Just a Lane with a `schedule` trigger, a skill and `raise` | A pack; one line (open question 3: add-on) |
| Compliance and legal (§7) | Consulting material, not isolation | A template in the consulting kit; one link |
| Browser origin limits, password handling (§4) | New mechanism. `allowHosts` and "no credential in the sandbox" cover it | Cut |
| SMT off (§4) | One VM per client: no shared hardware | Cut |
| Spotlighting, classifiers (§3) | Optional, so not design | Cut |
| "Rebuilt automatically" images | That is the `dependency-update` lane | Cut the mechanism; keep the default |

## Already covered: reference, do not restate
- No credentials in the sandbox, no forge write, egress fixed at start, kill switch: identity invariants 2, 4, 6, 7.
- Default-deny network, proxy as only resolver, metadata address, isolation floor, nested Docker: runtime invariants.
- Plan, then execute: a human accepts every agent-raised item (agent requests invariant 1); signals does triage.
- "One work item, its own repos": factory-as-code default "no cross-app reading".
- Pack pinning, `packs.allow`, lock is always-human: factory-as-code "Trust".
- One factory per client: runtime's decision 1. Do not decide it twice.

Principles 1–5 repeat the table; keep "nothing to steal / reach / trust later" as its row groups.

## Keep
1. Threat paragraph.
2. Blast-radius table, each row linking to the owning invariant.
3. Memory rule: the only threat no other document closes.
4. Rule of Two, as the **review test** for new lanes and policies.
5. Supply-chain defaults, as configuration.

## Invariants: which are truly needed
- **Memory via reviewed PRs: yes, one invariant, reworded.** "Nothing a run writes outlives its sandbox except through its own branch and pull request, or as a raised request." If the factory has no shared memory store outside git, this follows from identity invariant 6 and the always-human paths. State it so nobody adds a vector store later.
- **Rule of Two: not a service invariant.** The service cannot tell what "untrusted input" is, and C is already cut by existing invariants. Closes open question 1: no A/B/C tags. The one real gap is `egress: open`, the only setting that completes the three. One sentence in the Policy table is enough.
- **Agent-to-agent text is untrusted:** already true; rights come from Policy, not input. One sentence.

## Minimal spec delta
1. **Service invariant (new):** the memory sentence above.
2. **Policy table, `ceilings.egress`:** add "`open` gives a run untrusted input, private code and free egress together; allow it only for apps with no private data."
3. **No lock change.** MCP hashes in `factory.lock` contradict factory-as-code ("MCP server definitions and pins in manifests" are out of scope; servers are service config, names only). Thinner: MCP servers run from images pinned by digest in service config, and a pinned server cannot change its descriptions. Remote third-party MCP stays off by default; revisit when a client needs one.
4. **No mirror fields.** A 7-day release age and install scripts off are package-manager settings (`npm`, `pnpm`, `uv` have them). Ship them in the base image config, with the mirror URL as deployment config. Cost: native modules need a reviewed per-app exception.
5. **Deployment defaults, not spec:** hardened base images; Kubernetes "Restricted" with `hostUsers: false` in the `k8s` adapter.

## Open
Does any design (onboarding learnings, signals) plan a memory store outside git? If so, the new invariant forbids it; settle that there.
