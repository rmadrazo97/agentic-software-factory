# ahead-v06-egress: `packages/egress-envoy` (build-ahead for v0.6 V6-4, part of V6-5)

Plan: `docs/poc/plan-v0.6.md` §3.3, §5, §7 (inv-48 policy group, inv-52, inv-53, inv-54), §8 V6-4/V6-5.
Contract shapes not yet in seams/api: `src/proposed-contract.ts`; diff in `requests/ahead-v06-egress.md`.

## What is here

| File | What |
|---|---|
| `src/proposed-contract.ts` | `EgressPlan`, `InjectRule`, `Proxy`, `ProxyHandle`, `ProxyRefused`, `INJECTION_MODE = 'off'`, `EGRESS_PLAN_RULES`, `EgressPlanInput` |
| `src/hosts.ts` | `hostProblem` (FQDN only: no wildcard, port, path, user part, IP literal incl. inet_aton forms, single label, local-only suffix), `isPublicIPv4`, `splitAuthority` |
| `src/plan.ts` | `buildEgressPlan(input) → EgressPlan \| Refusal[]` (pure); `planProblems` (re-check of any plan) |
| `src/schema.ts` | Strict zod schema of exactly the emitted Envoy v3 subset; render types are inferred from it |
| `src/render.ts` | `renderEnvoy(plan, options)`, `renderEnvoyJson`, `envoyRunFiles(runDir)` |
| `src/validate.ts` | `checkEnvoyConfig(config, plan)` (schema + inv-53 narrowing rules), `findEnvoyBinary`, `envoyValidate` |
| `src/testing/node-proxy.ts` | `NodeProxy implements Proxy`: the test-only reference proxy |
| `src/testing/envoy-sim.ts` | Model of Envoy's vhost/route selection, to ask the rendered config allow/deny without a binary |
| `src/testing/random-plan.ts` | Seeded PRNG plans for the property test (no new dependency) |
| `test/golden/*.json` | `none`, `mirrors-seat`, `open-seat`, `inject` (regenerate: `UPDATE_GOLDEN=1`; compared as data, Biome formats them) |

Deps: `@asf/seams`, `zod` (catalog). No new npm package; lockfile gains only the importer.

## Choices *(ours)*

- **Plan rules.** `none` drops `allowHosts` and mirrors (narrowing, not a refusal). A host that is both mirror and
  `allowHosts` is a mirror (narrower wins). A seat host the sandbox could reach is refused (`seat-host-in-sandbox`).
  Refusal messages carry field and index, never host text.
- **Injection off.** `buildEgressPlan` refuses every inject rule while `INJECTION_MODE === 'off'` (and also checks
  identity 5: inject host in `allowHosts`, not a mirror, not a seat host). So no wiring path can build an injecting
  plan; renderer and `NodeProxy` take hand-made plans in tests so injection is built and tested (owner call 2).
- **Envoy shape.** Sandbox listener is CONNECT-only. Tunnels: `<host>:443` → `dfp_tunnel` (CONNECT terminated, bytes
  unread). Read hosts (mirrors, inject): `<host>:443` → cluster `sandbox_ended` = an Envoy **internal listener**
  (bootstrap extension `envoy.bootstrap.internal_listener`) that ends TLS with one per-sandbox leaf from an SDS file
  (SANs = every read host) and routes the inner request by its Host to `dfp_tls` (upstream TLS, `auto_sni`,
  `auto_san_validation`, system CA bundle). So "two listeners" in §3.1 means two sockets; the internal one has none.
- Inside `sandbox_ended` the inner Host decides (CONNECT to a mirror then `Host: <tunnel host>` is 403). Credential
  and upstream always follow the inner Host, so a Host/CONNECT mismatch cannot move a secret to another host. Per-host
  leaves with `server_names` filter chains would be a further hardening; not needed for the rules here.
- **Mirrors:** routes `GET` and `HEAD` only (`:method` exact), vhost `request_headers_to_remove` authorization,
  cookie, proxy-authorization. **Inject:** one `credential_injector` per rule (`asf.inject.<i>`), `disabled: true`,
  enabled per route by an empty `envoy.config.route.v3.FilterConfig`, `overwrite: true`,
  `allow_request_without_credential: false`, secret from `<runDir>/sds/secret-<ref>.yaml`; inject routes strip the
  other two credential headers but not their own (route header removal runs at the router, after the injector).
- **Every** virtual host ends with a CONNECT 403 and a `prefix: /` 403; one `*` host denies all. `open` adds `*:443`
  behind a guard route that 403s IP literals, inet_aton forms, single labels and local-only suffixes
  (`OPEN_DENY_AUTHORITY`, RE2); seat hosts get exact-domain deny hosts so the wildcard cannot reach them.
- HCM hardening: `normalize_path`, `merge_slashes`, `path_with_escaped_slashes_action: REJECT_REQUEST`,
  `headers_with_underscores_action: REJECT_REQUEST`, `ignore_port_in_host_matching: false`, DNS cache `V4_ONLY`.
  No `admin`, `allow_any` or original-destination anything; the strict schema and a key/value walk both refuse them.
- `renderEnvoy(plan, options)`: plan §3.3 says `renderEnvoy(plan)`; listener addresses and the run folder are
  deployment facts, so they are a second argument. It throws `RenderRefused` on any plan/option problem.
- Access log: one JSON line per request with `listener, authority, method, code, action, class` (route metadata
  `asf.egress`). Plan says `host, port, …`: Envoy has no command operator for the authority's port alone, so the
  denial reader (V6-5) splits `authority`. No header is logged, so a secret cannot be.
- **NodeProxy** reads the same plan and mirrors those rules over real sockets; it adds the post-resolution check
  (every answer public IPv4, else 403). With `endedTls` it ends TLS on CONNECT to read hosts; without it that
  CONNECT is 403 (fail closed; the CA itself is V6-5's `ca.ts`). Test convenience: absolute-form
  `http://<read host>/…` is read the same way (Host header must equal the URL host). Paths with dot segments,
  `%2f %5c %2e %00`, backslashes or control characters are 403 (Envoy normalises or rejects; refusing is never
  wider). Test hooks: `resolve`, `dial`, `crash()`, `accessLog()`.

## Findings for the coordinator

1. **Safety gap in Envoy (inv-48 policy case "a listed name resolving to a private address").** The dynamic forward
   proxy dials whatever DNS answers; nothing in the config can refuse a private answer. NodeProxy refuses it; real
   Envoy needs a host firewall on the Envoy process (deny RFC 1918, 100.64/10, 127/8, 169.254/16, …) or a filtering
   resolver. See request §6.
2. **Not validated against a real Envoy here.** The build container has no Envoy. The `envoy --mode validate` tests
   run when `ENVOY_BIN` (or `envoy` on PATH) exists and are reported as skipped otherwise (3 skipped). I downloaded
   the official v1.34.1 release binary (sha256 matched the release's checksums file) but this session's permission
   policy refused executing it, so it was deleted unrun. Points to confirm first in the CI job: the empty
   `FilterConfig` enabling a `disabled` filter; `credential_injector` and the generic credential being in the
   non-contrib build; CONNECT terminated into an internal-listener cluster; `*:443` as a suffix-wildcard domain;
   `%METADATA(ROUTE:asf.egress:action)%` in `json_format`. The schema and `envoy-sim.ts` follow the v3 docs; a
   field-name mismatch would show there as a validate failure, not as a widening.
3. Plan names the package `packages/proxy`; this one is `egress-envoy` per the task (request §5).

## Tests (175 passed, 3 skipped: `envoy --mode validate` without a binary)

- `plan.test.ts`: host rules table (inv-53 refusals: `*`, port, path, IP literal, inet_aton, single label, local
  suffixes), public-address table, plan classes per egress, narrowing, seat refusal, type test that
  `plan.sandbox` has no `passThrough` (inv-51), injection off and identity 5 (inv-54), malformed inject rules.
- `render.test.ts`: goldens + checks; default deny and allow-listing through `simulateEnvoy` (none denies all;
  unlisted, other ports, IP/IPv6 literals, sub-domains, seat hosts, metadata all 403; mirrors GET/HEAD only; inner
  Host decides; seat listener only its hosts; open guard); injector enabled only on its rule; mutation tests that
  `checkEnvoyConfig` catches an `admin` block, `allow_any`, `ORIGINAL_DST`, an allow on `*`, an out-of-plan domain,
  a missing deny tail, a seat host on the sandbox side, a writing mirror, kept credential headers, a wrong or
  missing cluster, an injector enabled by default or on the wrong route; `RenderRefused` cases; **property test
  over 400 seeded random plans** (with inject rules): schema, every narrowing check, and simulated verdicts for
  every listed host plus probes on ports 443/22/80 match the plan exactly.
- `testing/node-proxy.test.ts` (real sockets, no network): default deny (none, unlisted, port 22, no port, IP
  literals, metadata, sub-domain, seat host, private/metadata/mixed/IPv6-only DNS answers; nothing dialled), tunnel
  echo, `open`, seat listener, mirrors read-only with credential headers removed and POST/PUT/DELETE/PATCH never
  reaching upstream (inv-52), path tricks, ended TLS with an openssl leaf (skips only if openssl is missing),
  injection: canary on the bound rule overwriting the sandbox's header, 403 off-rule incl. `..` and `%2f`, canary in
  no log line, denial, handle or other host (inv-54), refused start without a usable secret, denial counts, fixed
  log fields, stop idempotent, crash → `onExit` (inv-47 hook).
- `envoy-validate.test.ts`: `envoy --mode validate` per plan when a binary exists; `findEnvoyBinary`.

## Gates run in the worktree

`tsc -b packages/egress-envoy` ok; `vitest --project @asf/egress-envoy` 175 passed, 3 skipped (stable over 3 runs);
`biome check . ../packs/core` ok (440 files); `depcruise packages e2e ../packs/core` no violations (392 modules).

## Not done (V6-5 and later)

`ca.ts` (per-sandbox CA and leaf), `envoy-runner.ts` (per-run folder 0700, start, wait for listeners, exit),
`denials.ts` (tail the log; drop lines with unknown fields), `proxyContract`/`egressContract` in seams (the
NodeProxy tests here are written so they can move into `proxyContract` unchanged in spirit).
