# Triage lists the network sources a brief needs

## Goal
When a request needs files from an outside source (for example vendoring a folder from a public upstream repository), triage lists each source with its URL and pinned commit or version in the draft brief and marks the brief as needing a network read. The owner sees the sources when they accept, so accepting the brief accepts those sources on purpose, and the build and fix steps receive them as part of the accepted brief. Requests that need no network read are drafted exactly as today. Implement as specified in specs/GH-121/2-triage-network-sources.md (read it first). Order: build this first; spec 1 builds on it.

## Today
- Triage output is `DraftBriefSchema` in `core/packages/api/src/steps.ts` (strict: `route`, `title`, `intent`, `acceptance`, `questions`). The stored body is `BriefBodySchema` / `StoredBriefBodySchema` (same file), which extend it.
- The brief a step sees is `BriefInputSchema` (title, intent, acceptance only), built by `briefInput` in `core/packages/service/src/review/steps.ts`.
- The brief's hash covers the served body (`briefSha256`, issue 37 note in `steps.ts`), so a field on the served body is covered by the owner's accept; an absent optional field leaves old hashes unchanged.
- The triage instructions are `packs/core/skills/triage/SKILL.md` (with `packs/core/kit/triage.md`). Golden triage cases are in `packs/core/golden/triage/<case>/` and must parse against the api shapes (`packs/core/src/golden.ts`).

## Change
- Add an optional field `network` to `DraftBriefSchema`: `{ sources: [{ url, pin }] }`, 1 to 5 sources. `url` is an `https` URL, at most 300 characters, with no user name or password in it. `pin` is the commit SHA, tag or version, 1 to 100 characters; for a git source (a repository or a raw file in one) it must be a full 40-hex commit SHA, because tags can move. The field's presence is the "needs a network read" mark; a brief without a network read has no `network` field at all (never an empty list).
- `BriefBodySchema` and `StoredBriefBodySchema` inherit it. `BriefInputSchema` gains the same optional field and `briefInput` copies it, so build, fix, verify and spec steps see the accepted sources in `get_step_input`. Masking applies as for other brief strings.
- The triage skill text says: when the change needs content read from outside the app (vendoring, a pinned upstream file, a dataset), list each source in `network` with its URL and pin; if the request gives no pin, ask for one in `questions` (with a recommended pin policy) rather than inventing it; otherwise leave `network` out.
- The brief as shown to the owner before accept (status, CLI and chat doors' brief view) shows a "Needs a network read" line with each URL and pin, as fixed text, so the owner accepts them knowingly.
- Add a golden triage case (for example `packs/core/golden/triage/vendor-upstream/`) whose output lists one source with a pinned commit. The existing cases stay without `network`.

Likely files: `core/packages/api/src/steps.ts`, `core/packages/service/src/review/steps.ts`, the brief view rendering in the doors, `packs/core/skills/triage/SKILL.md`, `packs/core/golden/triage/`.

## Decisions
- One optional object instead of a flag plus a list: the flag can never disagree with the list. (Our choice; criteria 3 and 4 still read naturally: the field present marks and lists, the field absent has neither.)
- The sources live on the served, hashed brief body, not on the classification side channel, because the brief asks that the owner accept them with the brief.
- Auto-accept (`core/packages/service/src/intake/auto-accept.ts`, `policy.autoAccept`) skips any draft with `network`; it stays a draft for a person's accept. Reason: otherwise a requester matched by a standing rule could add sources the owner never sees.
- Optional everywhere, so briefs and step inputs without it are byte-for-byte as before (the X-1 convention used in `steps.ts`).
- `https` only and no credentials in the URL: the kit rule (spec 1) allows public reads only.
- A missing pin becomes a triage question rather than a guess. Assumption: the requester can name a pin.

## Out of scope
- Fetching or checking the sources in the service, and any sandbox network allow-list.
- Spec 1's kit wording and spec 3's blocker parking.

## Acceptance criteria
- For a request that needs files from a named upstream source, triage output lists that source with its pinned commit or version and marks the brief as needing a network read.
- For a request that needs no network read, triage output has no network sources and no network flag.
- An accepted brief with network sources serves them to build and fix steps in get_step_input, and a brief without them is served exactly as before.
- Each source is an https URL of at most 300 characters with no user name or password, plus a pin of 1 to 100 characters; the schema rejects other schemes, credentials in the URL and an empty list. A git source's pin is a full 40-hex commit SHA.
- network sits on the hashed served body: changing the sources changes briefSha256 and needs a new accept.
- A brief with network sources is never accepted by a standing auto-accept rule (intake/auto-accept.ts); it needs an explicit person's accept, and the brief view before accept lists every URL and pin.

## Tests
- Criterion 1: the new golden triage case parses against `DraftBriefSchema` with `network` holding the URL and pin (pack golden lint); an api test parses a draft with `network` and rejects one with a non-https URL, an empty list or a URL with credentials.
- Criterion 2: the existing golden triage cases still parse and have no `network` field; the api test checks a draft without `network` parses unchanged.
- Criterion 3: a test of `briefInput` with and without `network`, and a check that the brief hash of a body without `network` is unchanged.
- Run only the touched test files.

## Risks
- Growing a strict, served schema: any door or store path that rebuilds the brief body field by field could drop `network` and change the hash at accept. Reviewer: check every place that copies a brief body.
- Triage is a model; it may miss a source or invent a pin. The owner's accept is the control, so the brief view must show the sources clearly.
