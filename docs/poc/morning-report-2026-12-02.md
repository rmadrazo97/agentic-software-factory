# Morning report, 2026-12-02

**The whole roadmap is built and on main, and CI is green.** v0.1 to v0.8, the agentic defence work, local mode and every planned v1.x module are in. Each v1.x module is off until you switch it on, and the default install is the same as v0.8.

## Numbers
| Check | Result |
|---|---|
| Full test suite (Postgres 16, Node 24) | 10,049 passed, 0 failed |
| Seat-route end-to-end | 206 passed, 2 skipped |
| Typecheck, lint, dependency rules, licence gate, shell lint, kit tests | All clean |
| GitHub CI on main | Green (4 of 4 checks) |
| Independent reviews overnight | 4 reviews, 33 findings: every high, medium and low fixed with a regression test; the rest recorded |

## Built overnight (v1.x)
Accept screen, scheduled runs, Ask, campaigns skill, team chat door, curator, multi-app, new-product pack, scheduled security scan, shadowing (text only), Presidio redactor. Held by your decision 70: Teams, cloud routes, Kubernetes, OpenBao, SPIRE.

How to switch each one on: `docs/getting-started/07-optional-modules.md`. Full detail: `core/.build/notes/v1x-closeout.md`.

## What only you can do
1. **Run it locally.** In Claude Code, run `/factory-setup`, then `/factory-onboard-repo` on one of your own repos (`docs/getting-started/`). This is the first real use.
2. **Switch each module on once in ring 0** (exit check 3), with the guide above.
3. **Manual spikes:** S0 and S3 to S7; ID-1, T-1, OR-1, KR-2; one real OSV-Scanner run; the pnpm exemption on a real project.
4. **Things that cannot be tested here:**
   - real E2B and Envoy conformance;
   - Docker build and compose on a real host;
   - Langfuse;
   - a Slack install callback on `127.0.0.1`;
   - Presidio on a Mac.

## Calls waiting for you (each built in its safe or off form)
| # | Question | Built meanwhile |
|---|---|---|
| v1.x call 1 | Record "modules built ahead, off by default" in the decision log | Not recorded for you |
| v1.x call 10 | Campaigns may open several PRs for one item (touches decision 34) | One PR per run |
| Team chat | Let level-authorized members accept on the page | The owner accepts |
| Team chat | Drop the pinned DM door in team mode; start the team door from `factory up` | Both doors run; team door started by hand |
| Curator | Wire the model step for written proposals | Deterministic removals only |
| Multi-app | Cross-app items (decision 21); app devcontainers | Refused |
| Presidio | Refuse or queue when it is down at start; image digest; health line | Refuses the start |
| Security pin | Make the `security` pin strict like `new-product` | Unchanged |

Still deferred from before (business): C6, P7, T1, K4a, K5.
