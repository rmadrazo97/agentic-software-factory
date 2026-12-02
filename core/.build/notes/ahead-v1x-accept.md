# Ahead `v1x-accept`: the accept screen (plan-v1.x ACC)

Package `packages/accept-screen` = `@asf/accept-screen`. Deps: `@asf/api`, `zod` (both already in the catalogue; no new third-party package, licence gate unchanged). Contract proposals: `core/.build/requests/ahead-v1x-accept.md`.

State: `tsc -b packages/accept-screen` passes; 68 tests pass (`pnpm --filter @asf/accept-screen test`); Biome passes; dependency-cruiser passes. Spot mutations (Origin check off, Host check off, nonce not deleted) each fail named adversarial tests.

## What it is
- `resolveAcceptScreen(DeployConfig.accept, deps)`: null when absent (off; nothing bound), options when valid, `AcceptScreenConfigError` (rule, field paths, never a value) when wrong.
- `startAcceptScreen(options)`: one `node:http` listener on `127.0.0.1` or `::1` only (schema and listener both check), with request, header and keep-alive timeouts and an 8 KiB header cap. `createAcceptScreen(options).handle` is the bare handler if the service wants to mount it on its own listener.
- Routes: `GET /accept/<key>`, `POST /sign-in`, `GET /callback`, `POST /accept/<key>`, `POST /sign-out`, `GET /`. The link is `acceptLink(origin, key)`: key only.
- `AcceptBackend` port: `brief(key)` and the catalogue's `accept` action. The service keeps all of its own checks; the page adds its own in front.

## Safety choices (one line each)
- ACC-1: a session exists only after the web flow on the identity-only client, a `GET /user` that GitHub attributes to that client (`X-OAuth-Client-Id` required, factory App refused, no scope), and an owner match (ID and login). A non-owner gets no session and sees no brief. The token goes only to the service's `accept` (which verifies it again with `verifyUserSession`); it is never in a cookie, page, header, log or error.
- ACC-2: each brief view issues a nonce bound to the session, the key, the version and the hash shown; the POST carries version and hash, which must equal the nonce's; the page re-reads the brief and refuses a changed one before calling the service; the service's own hash check covers the race window.
- ACC-3: every brief string goes through `terminalClean` (bidi, invisible and control characters shown as `\u{…}`) and then HTML escaping; the backend's answer is parsed with `AcceptBriefViewSchema` (strict, catalogue caps) and not rendered if it fails. CSP `default-src 'none'`, the one stylesheet by hash, no `script-src`, `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'self'` (plus the IdP origin on the sign-in page, since `form-action` covers the redirect). Also `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, COOP/CORP same-origin.
- GET changes nothing: a signed-out GET (an unfurler) renders the sign-in button and creates no state or cookie, and looks the same for an unknown key. Sign-in starts with a POST. A signed-in GET only issues a capped nonce. The OAuth callback is a GET by the protocol; it consumes only a sign-in this browser started.
- CSRF: per-session token in each form (constant-time compare) and the single-use nonce; every POST needs `Origin` equal to the configured origin (absent or `null` refused), `Sec-Fetch-Site: same-origin` when present, `application/x-www-form-urlencoded`, body ≤ 4 KiB, each field once, no query string. Cookies `HttpOnly; SameSite=Lax; Path=/`, `__Host-` prefix and `Secure` when the origin is https. A cookie name sent twice counts as absent.
- `Referrer-Policy: same-origin`, not `no-referrer`: with `no-referrer` browsers send `Origin: null` on form POSTs, which the Origin check would then refuse.
- Lax, not Strict: the link arrives from chat (cross-site); Strict would drop the session on that GET. Lax is never sent on a cross-site POST, and the POST has its own checks.
- DNS rebinding: every request's `Host` must equal the configured origin's host (else 421), so a rebound name gets nothing; peers must be loopback addresses.
- Login CSRF: the OAuth `state` is bound to a pre-sign-in cookie (`asf-login`) and consumed once; PKCE S256 on every sign-in; codes are exchanged once.
- Lifetimes *(ours)*: session 30 min (capped by the token's `expires_in`), nonce 5 min, started sign-in 10 min. Caps: 16 sessions, 64 started sign-ins, 8 nonces per session (oldest dropped). All in memory: a restart signs everyone out.
- The refresh token from the exchange is dropped; the access token lives in the session only.
- Refusal pages show fixed text and the service's rule code and fixed message, escaped.

## Not done
- No device flow on the page (the plan names the web flow, spike ACC-S1); the CLI keeps device flow.
- No token revocation on sign-out (would need the client secret on `DELETE /applications/{client_id}/token`); the session is dropped and the token expires.
- Not wired: no `wiring.ts`, no door change, no `e2e` (wave 1 wiring agent). `E-ACC-a` (Slack request → link → accept → merge) needs the wiring.
- The non-loopback peer branch is not exercised by a test (the listener binds loopback only, so no test client can reach it from elsewhere).
- ACC-S1 (the real GitHub web flow on a private listener) is still a spike: the fake follows the docs below, not a recording.

## Sources for the fake IdP (public docs, read for the shapes; not recorded)
- GitHub Docs, "Generating a user access token for a GitHub App" (web application flow: `GET https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri`, `state`, `login`, `allow_signup`, `code_challenge`, `code_challenge_method=S256`; `POST https://github.com/login/oauth/access_token` with `client_id`, `client_secret`, `code`, `redirect_uri`, `code_verifier`; JSON answer `access_token` (`ghu_`), `expires_in` 28800, `refresh_token` (`ghr_`), `refresh_token_expires_in` 15897600, `scope` "", `token_type` "bearer").
- GitHub Docs, "Authorizing OAuth apps" (same endpoints; errors as 200 with `error`, e.g. `bad_verification_code`, `incorrect_client_credentials`, `redirect_uri_mismatch`; loopback redirect URIs).
- GitHub REST, "Get the authenticated user" (`GET /user`) and the `X-OAuth-Client-Id` / `X-OAuth-Scopes` response headers, as already relied on by `forge-github`'s `verifyUserSession`.
