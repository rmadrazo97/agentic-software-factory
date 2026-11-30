# Diagram review: fixes to make

Reviewed 2026-11-30 against `model.md`, the cited designs and `values`. Most important first. README and `model.md` text is already corrected; the items below need the HTML/SVG and PNG redrawn.

## Accuracy

| # | Diagram | Problem | Exact fix |
|---|---|---|---|
| 1 | 01 Overview (HTML, SVG, PNG) | Arrow C5 → C9 "mirrors, hosts" says the proxy carries sandbox traffic to the client's forge. The sandbox never reaches the forge; mirrors are read-only package registry hosts plus `allowHosts` (security 4, identity 6). | Remove C5 → C9. Add a small unnumbered external node "Registries, allowed hosts" in the external zone beside C10 and draw C5 → it, label `read-only hosts`. `model.md` section 2 is already changed. |
| 2 | 01 Overview | Dashed arrow C8 → C4 "read-only" goes straight from the client's git into the sandbox, past the service. Runtime allows no host mounts: files enter only by the service's checkout and `putFiles`. A run also edits `AGENTS.md` in its PR, so "read-only" is wrong. | Remove C8 → C4. Draw C8 → C2 (dashed), label `protected-branch read`. Change C2 → C4 label to `create, files, destroy`. |
| 3 | 02 Trust boundaries | Only "no prod cred" is shown as blocked into the client zone. The rule the design leans on most, no forge credential in the sandbox, is not drawn. | Relabel the red line `NO FORGE OR PROD CRED`. Keep it stopping at the client-zone boundary. |
| 4 | 03 Lifecycle | State 1 Created is missing, though the caption says numbers match the model table. | Add a start node left of Triaged: tag `1`, title "Created", sub-label `request · signal · raise · trigger`, arrow to Triaged labelled `triage starts`. |
| 5 | 03 Lifecycle | In review is tagged `6 · HUMAN`, but the auto-merge tier has no human gate. | Change the tag to `6 · TIER`; sub-label `fixed checks pick the tier`. |
| 6 | 03 Lifecycle | "Close, expire" reads as if every item expires. Only an undecided agent raise expires at 14 days; private raises never do. | Label the arrow `CLOSE · RAISE EXPIRES 14 D`. |
| 7 | 04 Request to release | "The service publishes" is not shown: step 05 hands straight to 06. | Change 05 sub-label to `implementer, no forge access`; change 06 to title "Publish, review brief", sub-label `run branch + PR · fresh session`. |
| 8 | 10 Security, flow f | "Publishes nothing" is missing from the alert run. | Change f4 sub-label to `never the script`, and f5 sub-label to `count or raise · no publish`. |
| 9 | 10 Security, flow f | Arrow f5 → f6 implies every result pages. Only a suspected-malicious private raise pages. | Label the f5 → f6 arrow `suspected malicious`. |
| 10 | 07 Model access | The OpenRouter call is drawn as a plain grey "Call", yet the proxy injects the client's key there too. | Draw e4 → e3 in the same keyed style as e4 → e2. Rename the legend entry to "Call carrying the injected key"; keep teal fill only on e2. |
| 11 | 07 Model access | e5 → e6 runs through the "Factory run proxy" lane and can be read as passing the proxy. The `session` PR result is not shown. | Label the arrow `direct, not via proxy`. Change e6 sub-label to `seat pays · session PR`. |
| 12 | 06 Learning loop | Dashed arrow from 02 Lesson line to Context has the legend "Writes to context". The lesson is only a line in the run's PR until a human merges it. | Relabel the arrow `PROPOSED IN THE PR`. Split the legend: "Proposes (dashed)" and keep `CERTIFIED` on the 07 arrow as a solid teal line, legend "Merge writes to context". |
| 13 | 09 Flow c | c7 sub-label `live keys, no gate` can be read as "no human gate". c2 drops "client-owned". | c7: `live keys, gate removed`. c2: `client-owned, region`. |
| 14 | 09 Flow b | b4 `before any model` sits after three skill steps, which contradicts itself. | b4 sub-label: `secret scan, no model`. |
| 15 | 01 Overview | Label C2 → C9 omits checkout; C9 → C2 omits alerts. C9 → C6 "branch read" does not say who reads. | Labels: `checkout, publish, merge`; `webhooks, CI, alerts`; replace C9 → C6 label with `hosts protected branch`. |

## Clarity and layout

| # | Diagram | Problem | Exact fix |
|---|---|---|---|
| 16 | 07 Model access | Two numbering schemes: column headers 01–06 and node tags e1–e7 disagree (column 02 holds e4, column 03 holds e2 and e3). | Remove the numbers from the column headers; keep the words. Retag nodes 1–7 to match the README list. |
| 17 | 03 Lifecycle | Band label "PRIMARY PHASES" floats above Merged on the right, unlike the other two band labels. | Move it to the left edge above Triaged, or draw the middle band with its label on the left like the others. |
| 18 | 03 Lifecycle | Rolled back is only a note. | Add a dashed arrow from Released back to Queued labelled `rolled back: reopens`; keep the go-live note. |
| 19 | 06 Learning loop | The black Context node outweighs the teal focal node, so there are two focal points. | Give Context the neutral store fill with a normal border; keep teal on 07 only. |
| 20 | 01 Overview | Four long lines stack above the sandbox; `CREDS, STOP` and `PUBLISH, MERGE` sit at the line ends, far from their horizontal runs. | Fix 1 removes nothing here, so move both labels onto their horizontal segments, left of centre, staggered. |
| 21 | 01 Overview | `TEMPLATES` and `OWN SEAT` labels sit on zone borders, away from their lines. | Move `TEMPLATES` beside the vertical dashed segment at mid-height; move `OWN SEAT` inside the person zone. |
| 22 | 08 Engagement | "sheet signed" is unclear alone. | Stage 02 text: "Host in the client's cloud, GitHub App, compliance sheet signed". |
| 23 | 07 Model access | Lane "Anthropic org or seat" holds the person's seat, but the own agent may be any vendor's. | Rename the lane `PROVIDER · ORG OR SEAT`. |

## Checked and correct

- 02: all egress through the proxy, default-deny, key injected at the proxy, publish only to run branch and PR, policies read from the protected branch, deploy by client CI.
- 05: all six layers, change rules and the always-human note match `factory-as-code`.
- 07: personal mode drawn dashed, "not built", refused.
- 08: seven stages match `business`, `operator-model`, `value`, `delivery` (four exit checks, 8-week rule).
- 10 flow g: order, second owner, five shadow runs, later Policy PR.
- Telemetry: one-way arrow from the service only.
- Legends are outside every drawing; accent is on one or two nodes everywhere except item 19.

## Outside the diagrams

- `docs/delivery/README.md` line 9 says "Three exit checks and one `CODEOWNERS` line"; its own table and decision 36 say four. The diagrams use four.

## Resolution

Applied 2026-11-30 to the HTML (and `01-overview.svg`); every changed PNG re-rendered at 2x and checked in light and dark. 05 was unchanged.

1. Fixed. C5 → C9 removed; new unnumbered external node "Registries, allowed hosts" (group id `ext-hosts`) left of C10, with C5 → it labelled `READ-ONLY HOSTS`.
2. Fixed. C8 → C4 removed; C8 → C2 dashed, `PROTECTED-BRANCH READ`; C2 → C4 is `CREATE, FILES, DESTROY`. C4 and C5 moved right (C5 narrowed) so the longer label fits.
3. Fixed. Red line relabelled `NO FORGE OR PROD CRED`, still stopping at the client-zone boundary; `desc` updated.
4. Fixed. Start node `1` "Created" (`request · signal` / `raise · trigger`, two lines) with `TRIAGE STARTS` to Triaged. Canvas widened to 1520.
5. Fixed. Tag `6 · TIER`, sub-label `fixed checks pick the tier`.
6. Fixed. Arrow labelled `CLOSE · RAISE EXPIRES 14 D`.
7. Fixed. 05 sub-label `implementer, no forge access`; 06 is "Publish, review brief", `run branch + PR · fresh session`. Both nodes widened, canvas 1552.
8. Fixed. f4 already read `never the script`; f5 is `count or raise · no publish` (node widened, canvas 1328).
9. Fixed. f5 → f6 labelled `SUSPECTED MALICIOUS`.
10. Fixed. e4 → OpenRouter now teal with the accent marker, like the Anthropic call; legend already read "Call carrying the injected key"; the plain-call entry is now "Call, no key". Teal fill stays on node 2 only.
11. Fixed. Launch → seat labelled `DIRECT, NOT VIA PROXY`; node 6 sub-label `seat pays · session PR`.
12. Fixed. Dashed arrow relabelled `PROPOSED IN THE PR` and redrawn orthogonal (it was diagonal); 07 → Context is a solid teal `CERTIFIED` line. Legend: "Proposes (dashed)", "Merge writes to context".
13. Fixed. c7 `live keys, gate removed`; c2 `client-owned, region`. Columns 2, 4 and 7 widened so the labels fit (canvas 1360).
14. Fixed. b4 `secret scan, no model`.
15. Fixed. Labels `CHECKOUT, PUBLISH, MERGE`, `WEBHOOKS, CI, ALERTS`, `HOSTS PROTECTED BRANCH`. To give the last one room, C9 → C6 now leaves C9's right edge, and the template arrow enters C9 from below.
16. Fixed. Column numbers removed (words kept); nodes retagged 1–7 to match the README list.
17. Fixed. Middle band drawn with `PRIMARY PHASES` at its left edge, like the other two bands.
18. Fixed. Dashed Released → Queued arrow `ROLLED BACK: REOPENS` (hops the limit arrow); the go-live note kept; the rollback note dropped as redundant.
19. Fixed. Context uses the neutral store fill and normal border; teal is on 07 and its arrow only.
20. Fixed differently. `CHECKOUT, PUBLISH, MERGE` now sits on its horizontal run, left of centre. `CREDS, STOP` was rerouted under the sandbox (C2 bottom → C5 bottom), so only three lines stack above it. Labels are staggered.
21. Fixed. `TEMPLATES` sits beside the vertical dashed segment at mid-height; `OWN SEAT` is inside the person zone.
22. Fixed. Stage 02 reads "Host in the client's cloud, GitHub App, compliance sheet signed" (three lines).
23. Fixed. Lane renamed `PROVIDER` / `ORG OR SEAT`.

Also changed: 01 subtitle now says five trust zones (it said four; the README and the drawing have five). `desc` text was updated where the content changed (01, 02, 03, 04, 06, 07, 10).

Not changed: several labels the review specifies exceed the diagram-design skill's 14-character label limit (for example `CLOSE · RAISE EXPIRES 14 D`). They were kept as specified, each on an opaque mask with its gap. The `docs/delivery/README.md` line 9 mismatch is outside the diagrams and was left alone.
