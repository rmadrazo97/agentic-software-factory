# Allow reading public sources the accepted brief names

## Goal
Build and fix agents read the core kit's run rule literally. Today it forbids sending anything to a network service and names only package installs as an exception, so an agent that is asked to vendor files from a pinned upstream commit refuses and quietly leaves the work out. The rule should say plainly that reading a public source the accepted brief names (a pinned URL or commit) is allowed and is not sending data, while sending code, data or input to a service stays forbidden. Package installs stay allowed as today.

## Today
- `packs/core/kit/run.md`, section "Your limits", second item: "Do not send code, data or any part of the input to a network service. Installing the app's declared dependencies with its own package manager is allowed."
- The kit text is composed into every step's prompt by the core pack (`packs/core/src/compose.ts`); there is no digest of the kit text to update in `packs/core/pack.yaml`.
- No golden or test pins the exact wording of that line (searched `packs/core` and `core/packages`).

## Change
- Rewrite that item of `packs/core/kit/run.md` into three short items under "Your limits":
  1. Do not send code, data or any part of the input to a network service (unchanged meaning).
  2. Installing the app's declared dependencies with its own package manager is allowed (unchanged wording).
  3. Reading a public source that the accepted brief names, at the URL and pinned commit or version it gives, is allowed and is not sending data. Read nothing else from the network, and send nothing to it, while doing so (no tokens, no request bodies made from the checkout or the input).
- Wording stays plain, in the kit's style, with no HTML comments and no invisible characters.
- A pack test asserts the three statements are present in the composed run text, so a later edit cannot drop the exception or the prohibition silently.

Likely files: `packs/core/kit/run.md`, one test next to the pack's existing tests (for example `packs/core/src/pack.test.ts`).

## Decisions
- The read is limited to sources the accepted brief names, because the owner accepts the brief on purpose; anything the agent finds on its own stays off limits. (From the brief.)
- "Public" means no credentials are needed; the rule says the agent must not supply any. Reason: the kit already forbids looking for credentials, and a private source would need one.
- This change only states the rule. Making triage list the sources is spec 2; parking on a blocker is spec 3. They ship apart, as the brief allows.

## Out of scope
- Any network enforcement in the sandbox (egress rules, mirrors). The brief notes the network was open; this change is about the instruction text.
- Triage output and brief fields (spec 2), step report and run parking (spec 3).

## Acceptance criteria
- The core kit run rule says that reading a public source named in the accepted brief (a pinned URL or commit) is allowed, and that sending code, data or input to a service is still forbidden.
- The package-install exception in the run rule is unchanged.

## Tests
- Criterion 1: a pack test reads the composed run text and checks it contains the allowed-read statement and the sending prohibition.
- Criterion 2: the same test checks the package-install sentence is present word for word.
- Run only the touched test file with the pack's test runner.

## Risks
- Wording too loose could read as permission to fetch anything a file in the checkout names. The reviewer should check the text ties the read to the accepted brief only.
- Every step kind gets this text; verify and spec steps gain the permission too. That is harmless (they only read) but the reviewer should confirm it is intended.
