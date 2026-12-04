# Draft: route tracker items by an app label (proposed decision 84)

> 2026-12-04 · **Draft for the owner's approval. Not decided.** Number 84 assumes the Teams draft takes 83; renumber at merge. The code is in the same pull request, so the owner can read the whole change before deciding.

## Proposed decision row

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 84 | Tracker items for several apps | **An item filed in the tracker may name its app with one `app:<name>` label.** The poll places it on that app if the app takes requests. No label: as today, the one app that takes requests, or unplaced. Two or more `app:` labels, or a name that is not a request app: unplaced (fail closed). The label routes only: the author gate (inv-71), triage-only before accept (signals 1) and full review are unchanged | A second app on one install (Rusty, `getrusty`, beside `asf-gui`) stops every polled item from being placed (owner call 5 assumed one app), and its public intake files into the tracker | `api/src/tracker.ts`, `seams` (fake, index), `tracker-github/src/mapping.ts`, `service/src/items/poll.ts`, tests |

Approve, change or reject it. Until it merges, an install with two request apps leaves every polled tracker item unplaced (and holds the poll's cursor), as today.

## The problem

`pollApp` (`service/src/items/poll.ts`) places a polled item on "the one app that takes requests"; with none or several it returns null, the item is not recorded, and the cursor stays (correctness review 9), so no later item is read either. That was right for one app (owner call 5). The owner's install now has `asf-gui` and is onboarding `getrusty`, whose public intake files bug reports, feature requests and voted app requests into the tracker. Door requests (`factory request --app`) already name their app and are not affected.

## The change

- `ItemFacts` gains an optional `appLabels?: string[]`: the names after `app:` on the item's labels, present only when there is at least one. Names only, no text: the facts still carry no title, body or comment (inv-70).
- `tracker-github` fills it from the issue's labels; `FakeTracker.fileAs` takes `appLabels`.
- `pollApp(config, appLabels)`:
  - no `app:` label → unchanged;
  - exactly one, naming an app that takes requests → that app;
  - otherwise → null (unplaced, cursor held, as for any unplaced item today).
  With a single request app, a label naming another app does **not** fall back to it: an item meant for an app that is not live yet waits instead of running on the wrong repo.

## What does not change

- Who wrote the item decides the gate, never the label: an item filed through an App, a bot or a non-member is gated (triage only, never auto-merged) whatever its label says.
- Only people and Apps with write or triage access to the private tracker can set labels, so the label is as trusted as the item's existence.
- The cursor rule: an item that cannot be placed holds the poll until it can. An `app:` label for an app that is not onboarded yet holds it too. Operators must not file `app:<name>` items before `<name>` takes requests; Rusty's intake bridge is switched on only after onboarding for this reason.

## Tests

- `poll.test.ts`: `pollApp` with labels (one, two, unknown, not a request app, single-app no fallback); an `app:api` item on a two-app install is recorded for `api` and stays gated by its App author; an unlabelled item on a two-app install is still unplaced and holds the cursor.
- `mapping.test.ts`: `factsOf` carries `appLabels` from `app:` labels and omits it when there are none.

## Open questions for the owner

1. Approve 84 as written?
2. Should an unplaceable item stop holding the cursor (skip and log it, then retry it on a later full read) now that several apps share a tracker? This draft keeps today's rule.
3. Should `factory request --app` also put the `app:<name>` label on the issue it creates, so a tracker reader sees the app? Not needed for routing (the door records the app itself); not in this change.
