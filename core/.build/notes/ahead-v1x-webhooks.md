# ahead-v1x-webhooks: notes

Built ahead for plan-v1.x TRG (inbound webhooks), in a worktree. Owned: `packages/webhooks/**`
(+ its `fixtures/`), this file, `requests/ahead-v1x-webhooks.md`. `pnpm-lock.yaml` gains only the
importer entry. No other file edited.
State: `tsc -b packages/webhooks` passes; Biome passes; dependency-cruiser passes (whole tree);
183 tests in 6 files. Not referenced from `core/tsconfig.json` yet (request 1).

## What it is
`@asf/webhooks`: a framework-neutral intake (`createHookIntake` → `receive(delivery)`) plus a Node
HTTP binding (`listenHooks`, `hooksRequestListener`) for `POST /v1/hooks/<source>`. Its only output is a
`WakeUp` with fixed fields; everything else is a status code with an empty body.

## Invariants and where they are tested
- **Off unless configured** (X-1, TRG switch): `createHookIntake` returns `null` for absent hooks or
  no source, without resolving a secret; the caller binds nothing. `config.test.ts` "off unless
  configured", `intake-github.test.ts` "off unless configured".
- **TRG-2 signature**: HMAC-SHA256 over the raw bytes, `timingSafeEqual` on two 32-byte digests;
  the header is parsed strictly (`sha256=` + 64 lower-case hex; no SHA-1 fallback, no whitespace,
  no proxy-joined duplicates, no arrays). GitHub's documented test vector passes. Re-serialised JSON
  with the same meaning fails. `verify.test.ts`, `intake-github.test.ts` "signature".
- **TRG-2 order**: method, source, capacity, content type, header formats, declared length,
  capped streaming read, signature, window, shape, ledger, rate cap, wake. Refusals before the read
  are asserted to pull 0 bytes; nothing is parsed before the signature passes (a non-JSON body with a
  bad signature is 401, not 400).
- **TRG-2 size cap**: `Content-Length` over the cap → 413 with nothing read; a lying or chunked
  body is cut at the first chunk past the cap and the source is closed; exact-cap bodies pass. Read
  deadline (408), mid-body disconnect (400), in-flight limit (503) bound memory and time.
- **TRG-2 replay**: ledger claim of `id:<delivery>` (+ `body:<sha256>` for GitHub) before the
  wake-up; duplicates answer 200 `duplicate` and emit `tamper.signal` (`decision: duplicate`).
  Alerts also carry a signed timestamp, ±300 s by default; the ledger keeps alert IDs 2×window+60 s,
  so a delivery leaves the ledger only once it is stale. GitHub IDs and digests are kept 7 days
  (≥ 72 h: GitHub's redelivery window). A full ledger fails closed (503).
- **No body stored**: the ledger receives only the delivery ID and a SHA-256; telemetry receives
  only the configured source name (or `*`) and a fixed reason code. Asserted with attacker text in
  the fixtures (PR title, comment, check output).
- **TRG-1 alert fields**: flat JSON object; only declared names (lower snake case; `__proto__`,
  `constructor` and the like cannot be declared); `id` = `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`, `hex` =
  `^[0-9a-f]{1,128}$`, `number` = finite (an integer must be safe), `bool` = JSON true/false. Anything
  else (spaces, newlines, upper-case hex, `null`, nested, arrays, strings for numbers, `1e400`,
  2^53+1, missing required) rejects the delivery. Output is frozen with a null prototype.
- **TRG-5 wake-up only**: `ForgeWakeUp` = kind, forge, source, event (allow-listed), lower-case
  delivery UUID, receivedAt, `lookup {repositoryId?, number?}` (positive safe integers from the
  signed body, read with `Object.hasOwn`, only for events that carry them). A wrong-typed lookup value
  rejects the delivery. Authentic events outside the wake list (`ping`, `star`, ...) answer 200
  `ignored` and touch nothing.
- **TRG-6 rate cap**: sliding hour per source (github 600, alert 12 by default); over it → 429
  `capped`, counted, `onCapNotice` at most once per source per hour; a failing notice sink changes
  nothing. A capped delivery is still claimed, so resending it later is a duplicate.
- **Telemetry**: `tamper.signal` with `extras.signal = 'webhook_signature'` (existing event, no new
  one), throttled to 30 per source label per hour; `counts()` keeps every rejection for the digest.

## Choices (one line each)
- A package, not `service/src/triggers/{hooks,verify}.ts` as the plan's paths say: the brief asked for
  `packages/webhooks`; the service keeps a thin `triggers/hooks.ts` (request 5).
- `kind` added to `hooks.sources[]` (plan has `{name, secret}`); per-source limits are optional.
- GitHub: `X-GitHub-Delivery` and `X-GitHub-Event` are not covered by the signature (GitHub docs), so
  replay is also keyed on the body digest, and the event is treated as a hint (allow-list only).
  Finding for the plan: `delivery_id unique` alone does not stop a GitHub replay (request 3).
- Alert scheme is ours: signed base binds source, timestamp and delivery ID, so none can be swapped
  and a delivery for one source never verifies on another.
- One secret per source, by registry name (config) and by value (start); minimum 32 bytes.
- Only `application/json` (GitHub's form-encoded option is refused with 415; onboarding sets JSON).
- Strict UTF-8 without BOM; invalid bytes are refused, not replaced.
- Unknown sources answer 404 and are labelled `*`; the path segment is never decoded, logged or used
  as a key (sources live in a `Map`, so `__proto__` cannot hit anything).
- Answers carry no body; a refusal sets `connection: close` and destroys an unread request.
- `listen.port` must be 1..65535; `listenHooks({ port: 0 })` overrides it for tests.
- `MemoryDeliveryLedger` caps rows (100k) and refuses instead of evicting live rows.
- No new npm dependency: `node:crypto`, `node:http`, `TextDecoder`.

## Sources (GitHub's public docs, as known; not re-fetched in this session)
- "Validating webhook deliveries": `X-Hub-Signature-256: sha256=<hex HMAC-SHA256(secret, raw body)>`,
  constant-time compare, test vector secret `It's a Secret to Everybody`, payload `Hello, World!`,
  digest `757107ea…3e17` (used in `verify.test.ts`).
- "Webhook events and payloads": delivery headers (`X-GitHub-Event`, `X-GitHub-Delivery` GUID,
  `X-GitHub-Hook-ID`, `User-Agent: GitHub-Hookshot/…`), payload shapes for `pull_request`,
  `issue_comment`, `check_run`, `push`, `ping`; payloads capped at 25 MB.
- "Handling failed webhook deliveries" / redelivery: a redelivery reuses the delivery GUID and can be
  made for deliveries from the past 3 days (hence the 72 h minimum retention).
- Fixtures under `fixtures/github/` are hand-written in that documented shape, not recorded from a
  live delivery (`cases.json` says `"provisional": true`); tests sign the exact file bytes.

## Not done / for the coordinator
- Requests 1–6 in `requests/ahead-v1x-webhooks.md` (tsconfig reference, `DeployConfig.hooks` type,
  secret registry use, store ledger + migration, telemetry attributes, service glue).
- Only GitHub and our `alert` scheme. GitLab (`X-Gitlab-Token`, a plain shared token, no HMAC) does
  not meet TRG-2 as written and is not supported.
- No secret rotation (one value per source); rotating means a restart with the new value.
- Live proof: spike TRG-S1 (ingress for `/v1/hooks/*`) and one real GitHub delivery against
  `listenHooks` (manual), which would also replace the provisional fixtures with recorded ones.
