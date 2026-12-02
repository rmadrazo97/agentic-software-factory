# ahead-v1x-presidio: notes (plan v1.x §4 PRS, built ahead in a worktree)

Owned: `packages/redactor-presidio/**` (`@asf/redactor-presidio`). Also written: this file,
`requests/ahead-v1x-presidio.md`, and the lockfile's importer entry for the new package (no new
third-party dependency). Nothing else edited.
State: `tsc -b packages/redactor-presidio` ok; tests 104 passed, 1 skipped (the PRS-2 contract case
on `maskRedactor`, which has no backend to break); Biome ok; dependency-cruiser ok (421 modules);
licence gate ok.

## What it is
- `PresidioRedactor` implements the proposed one-method `Redactor` seam (`src/proposed-contract.ts`).
  `redactorFromConfig(undefined)` returns `maskRedactor`: off unless `DeployConfig.redactor` is set.
- Pipeline: `mask` → Presidio Analyzer `POST /analyze` (entities = the field's allow-list) → spans
  validated, merged and applied locally → `mask` again. Optional Anonymizer is a cross-check only.
- `check()` / `checkPresidio(config)`: start-up probe (X-4): `/health`, `/supportedentities` per
  language (an allow-listed entity the Analyzer cannot find fails as `unsupported-entity`), Anonymizer
  `/health` if configured.

## Choices (one line each)
- Mask runs **before** Presidio too: secrets never reach it, and the mask's fold (NFKC, invisible
  characters removed) defeats zero-width/fullwidth evasion for Presidio as well. Side effect used by
  PRS-2: `redact(mask(x))` equals `redact(x)`, so a retry needs only the stored masked copy.
- Presidio offsets are Python code points; they are converted to UTF-16 indices (an emoji before a
  name would otherwise leave part of the name in clear). Lone surrogates are sent as U+FFFD.
- Any deviation in an answer (shape, types, entity name not `^[A-Z][A-Z0-9_]*$`, offsets out of
  range or empty, > 10 000 results, > 4 MiB, invalid UTF-8) rejects the whole answer: no partial use.
- Overlapping/touching spans are merged (union; label of the highest score): more redaction, never less.
- An entity Presidio returns that the field did not ask for is still redacted, as `[pii]`, counted `OTHER`.
- Placeholders follow the mask's style: `[person]`, `[email-address]`; all are fixed points of `mask`.
- Redirects are never followed (`redirect: 'manual'`, any 3xx = `http-error`); non-2xx bodies are
  never read (Presidio's error JSON can echo input); one time limit covers headers and body.
- Failures are fixed codes (`REDACT_FAILURES`); `redact` never throws; the package logs nothing; the
  optional `onEvent` hook gets redactor, configured field name, ok, reason, span count, ms.
- Unknown field → `field-not-configured` (fields live in a `Map`; `__proto__` etc. cannot resolve).
- Empty text is not sent (the Analyzer answers 500 "No text provided" to it).
- Config: Zod, strict; URL http(s) without credentials/query/fragment; invalid config throws
  `RedactorConfigError` starting `redactor presidio: invalid config at <path>`.
- The Anonymizer is not needed and not recommended (one more process that sees text). If configured,
  its output must equal the local splice or the call fails `anonymizer-mismatch`.
- `fetch` is Node's global (undici); it ignores `HTTP(S)_PROXY`, so the call goes straight to the
  internal-network host.

## Tests
- `contract.test.ts`: proposed `redactorContract` (in `src/testing/`, a test folder for the cruiser)
  on `maskRedactor`, Presidio analyzer-only and analyzer+anonymizer.
- `presidio.test.ts`: off-by-default, 12 bad configs (X-4), allow-list per field, request body shape,
  secrets never sent, retry-from-masked equivalence, events, Anonymizer cross-check, start-up check.
- `adversarial.test.ts`: code-point offsets (emoji, astral, Cyrillic, ZWJ), evasion (zero-width,
  fullwidth, soft hyphen, bidi), lone surrogates, JSON-looking input, overlaps, off-list entities,
  20 malformed answers, oversized body, 6 statuses, 5 redirect codes (other host receives nothing),
  hang, hang mid-body, reset, closed port, caller abort, too-long, prototype field names, non-string
  input, 5 Anonymizer faults, 60 parallel calls, and a canary run with console/stdout/stderr spied
  across every mode (no text in any line or event).
- Mutation checks run by hand: dropping the offset conversion, following redirects, or skipping the
  first mask each turn tests red.

## The HTTP fake (`src/testing/presidio-fake.ts`) and its sources
A `node:http` server on 127.0.0.1:0 serving `/health`, `/analyze`, `/supportedentities`, `/anonymize`
with Presidio's shapes, status codes and code-point offsets, plus per-route misbehaviours.
Sources (MIT, microsoft/presidio):
- REST API reference: https://microsoft.github.io/presidio/api-docs/api-docs.html
- Analyzer app (routes, errors: 400 on parse `TypeError`, 500 `{"error": ...}` incl. "No text provided",
  `PORT` default 3000, `LOG_LEVEL` env): https://github.com/microsoft/presidio/blob/main/presidio-analyzer/app.py (read 2026-12-01)
- Anonymizer app (`/anonymize` body, 422 `InvalidParamError`, `HTTPException` code, 500 "Internal server error"):
  https://github.com/microsoft/presidio/blob/main/presidio-anonymizer/app.py (read 2026-12-01)
- Operators (`replace` with `new_value`, default `<ENTITY_TYPE>`): https://microsoft.github.io/presidio/anonymizer/
- Docker images and ports: https://microsoft.github.io/presidio/installation/#using-docker

## Open / for the coordinator (details in `requests/ahead-v1x-presidio.md`)
- Seam + contract suite into seams; `DeployConfig.redactor` into api; `ADAPTERS` and root tsconfig reference.
- Wiring: intake holds triage on `ok: false` and retries from the masked copy; start-up `check()`.
- Compose overlay `deploy/compose.presidio.yaml` (internal network, no ports, `LOG_LEVEL=CRITICAL`,
  image by digest) and its `inv-PRS-3` test: outside this package, not built.
- Spike (plan): recall on consented real tickets; not code.
