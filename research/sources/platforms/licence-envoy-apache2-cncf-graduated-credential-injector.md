# Envoy proxy: licence (Apache-2.0), CNCF graduation and named production adopters, plus the maturity status of the `credential_injector` filter

> **Source record**
> - **ID:** S-558
> - **Author / org:** The Envoy Project Authors (envoyproxy/envoy repository); Cloud Native Computing Foundation (project page and graduation announcement)
> - **Type:** platform/repository (open-source repository + foundation pages) (folder: `platforms/`)
> - **Date:** repository as of retrieval (last commit 2026-11-30, `VERSION.txt` 1.41.0-dev); CNCF graduation announcement 2018-11-28; CNCF project page undated
> - **URL:** https://github.com/envoyproxy/envoy (`LICENSE`, `NOTICE`, `README.md`, `EXTENSION_POLICY.md`, `RELEASES.md`, `source/extensions/extensions_metadata.yaml`, `docs/root/configuration/http/http_filters/credential_injector_filter.rst`, `changelogs/1.30.0.yaml`, `1.34.0.yaml`, `1.35.0.yaml`, `1.40.0.yaml`, read from a shallow clone); https://www.cncf.io/projects/envoy/ ; https://www.cncf.io/announcements/2018/11/28/cncf-announces-envoy-graduation/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ LICENSE, NOTICE, README, extension policy, extension metadata and filter docs read from the clone; CNCF project page and graduation announcement read (via a fetch tool that summarises, so the adopter list is as the tool returned it). Not read: the envoyproxy.io website's own user list, CNCF annual surveys, any third-party audit of the `credential_injector` filter.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes plus short quotes (Envoy repository and docs Apache-2.0; CNCF pages treated as copyrighted)

## Summary
Envoy is licensed under **Apache-2.0** (repository `LICENSE` and `NOTICE`: "Copyright The Envoy Project Authors. Licensed under Apache License 2.0"). It was accepted into the CNCF on 13 September 2017 at the Incubating level and **graduated on 28 November 2018**, the third CNCF project to do so after Kubernetes and Prometheus. The graduation announcement names a long list of production users (Airbnb, Booking.com, eBay, Google, IBM, Lyft, Microsoft, Netflix, Pinterest, Salesforce, Square, Stripe, Twilio and others), with Pinterest and Lyft giving scale figures. The licence and maturity of Envoy itself are not in doubt. The finding that matters for us is narrower: the specific extension our identity design relies on, the **`credential_injector` HTTP filter and its `generic` and `oauth2` credential sources, are marked `alpha` with `security_posture: unknown`** in Envoy's own extension metadata, which Envoy's policy says is functionally equivalent to "requires trusted downstream and upstream".

## Detailed notes
**Licence**
- Root `LICENSE` is the Apache License 2.0; `NOTICE` names "The Envoy Project Authors" and points to it. No other licence file at the root; contributions are under DCO (`DCO` file).
- Apache-2.0 permits commercial use, modification and redistribution, including running Envoy as part of a paid service, with notice and licence-copy obligations on redistribution. Nothing in the repository restricts service use.

**CNCF status**
- README: Envoy "is hosted by the Cloud Native Computing Foundation (CNCF)", linking the 2017 announcement.
- CNCF project page: accepted 13 Sept 2017 at Incubating; moved to Graduated on 28 Nov 2018. Case studies listed on the page at retrieval: Subaru and a "Cloudchipr Client".
- Graduation announcement (28 Nov 2018, at AWS re:Invent): third project to graduate after Kubernetes and Prometheus; nearly 250 contributors and over 3,000 commits at that date; graduation included adopting the CNCF Code of Conduct.

**Production adopters named in the graduation announcement**
- Airbnb, Booking.com, eBay, F5, Google, IBM, Lyft, Medium, Microsoft, Netflix, Pinterest, Salesforce, Square, Stripe, Tencent, Twilio, Verizon and VSCO; Actapio and Datawire quoted; Solo and Tetrate mentioned.
- Pinterest: Envoy as edge proxy serving over 250 million monthly unique users. Lyft (where Envoy originated): hundreds of services, a thousand engineers, millions of requests per second.
- This list is from 2018. No current adopters file exists in the repository (none found in the clone).

**Security and release process**
- `RELEASES.md`: critical security fixes are owned by the Envoy security team and backported to the supported stable release branches; only security and reliability fixes are backported.
- `SECURITY.md` defines a Product Security Team and disclosure policy. README shows OpenSSF Best Practices, OpenSSF Scorecard and CLOMonitor badges.

**Extension maturity model (`EXTENSION_POLICY.md`)**
- Every extension carries a `status`: `stable` (production usable), `alpha` (functional but "has not had substantial production burn time, use only with this caveat"), or `wip`.
- And a `security_posture`: `robust_to_untrusted_downstream`, `robust_to_untrusted_downstream_and_upstream`, `requires_trusted_downstream_and_upstream`, `unknown` ("functionally equivalent to `requires_trusted_downstream_and_upstream`"), or `data_plane_agnostic`.
- Criteria for a robust posture include dedicated fuzz coverage, bounded buffering, live untrusted traffic for N months, auditable code and CODEOWNERS willing to vouch.

**The `credential_injector` filter (what our identity design uses)**
- Purpose (filter docs): inject credentials into outgoing HTTP requests for **workload** authentication; "does not handle end user authentication". Credentials go into the `Authorization` header (Basic or Bearer) or a configured header, with `header_value_prefix` for SDS/file-loaded secrets.
- Credential sources: `envoy.http.injected_credentials.generic` and `envoy.http.injected_credentials.oauth2` (client-credentials flow).
- Metadata at retrieval: `envoy.filters.http.credential_injector` has `status: alpha`, `status_upstream: alpha`, `security_posture: unknown`; both credential sources `status: alpha`, `security_posture: unknown`.
- History from changelogs: added in 1.30.0 (16 April 2024); made usable as an upstream filter in 1.34.0; "no longer a work in progress field" in 1.35.0 (API annotation, not implementation status); an OAuth2 `client_credentials` token bug fixed in 1.40.0.

## Key quotes
1. "Licensed under Apache License 2.0. See LICENSE for terms." (`NOTICE`)
2. "Envoy proxy is now the third project to graduate, following Kubernetes and Prometheus." (CNCF graduation announcement, 2018-11-28)
3. "`alpha`: The extension is functional but has not had substantial production burn time, use only with this caveat." (`EXTENSION_POLICY.md`)
4. "`unknown`: This is functionally equivalent to `requires_trusted_downstream_and_upstream`" (`EXTENSION_POLICY.md`)
5. "This filter does not handle end user authentication." (credential injector filter docs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/identity: Envoy is "Apache-2.0 · CNCF graduated †" (†: no source record yet) | Apache-2.0 per `LICENSE`/`NOTICE`; graduated 2018-11-28 per CNCF | ✅ confirmed (this record closes the †) |
| docs/identity: "the proxy is Envoy" with `credential_injector`, "the pattern Anthropic's agent guidance names [S-298]" | The filter exists and does what we need, but Envoy itself rates it `alpha` with `security_posture: unknown` | ⚠️ differs: proven proxy, unproven extension |

## Relevance to our framework
**docs/identity (Envoy as the egress and injection proxy).** Licence: no issue. Apache-2.0 allows us to ship Envoy in the factory Compose file, run it on a client's VM, and operate it for a fee in Line A; the client keeps it if we leave. CNCF graduation and the adopter list make Envoy itself a clear "borrow proven parts" choice.
- **(a) Pattern:** an off-the-shelf, graduated proxy as the only place credentials are added, with workload (not end-user) credentials. The caveat is the extension, not the proxy: in our design the downstream is the sandbox, which runs an agent we treat as possibly fooled, so it is exactly the "untrusted downstream" that an `unknown` posture does not cover.
- **(b) Lightest adoption:** keep Envoy; add to the existing identity spike a check that the agent cannot reach the injector except through routes we register, and keep the injector config minimal (generic source, static or SDS secrets, per-route). Pin the Envoy version and track the extension's `status` in `extensions_metadata.yaml` on each upgrade. If the spike finds the injector fragile, the next step is to look for a `stable` Envoy filter that can add the header (not checked in this record), not a home-grown proxy.
- **(c) Values:** serves *borrow proven parts*, *seams not vendors* (any proxy that can inject per route can replace it) and *the client owns it*. Strains *safe by structure* slightly until the alpha extension is tested against an untrusted downstream; record it as a known risk in identity's spike, not a blocker.
