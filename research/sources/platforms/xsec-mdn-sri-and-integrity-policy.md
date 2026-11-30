# Subresource Integrity and the Integrity-Policy header (MDN "Subresource Integrity" + MDN "Integrity-Policy" + MDN browser-compat data + Scott Helme, "Integrity Policy - Monitoring and Enforcing the use of SRI")

> **Source record**
> - **ID:** S-513
> - **Author / org:** MDN Web Docs (Mozilla and contributors); mdn/browser-compat-data; Scott Helme (personal blog, also Report URI founder)
> - **Type:** platform/repository (web-platform reference docs and compat data) + one practitioner blog post
> - **Date:** MDN pages live (read 2026-11-30); Helme post 2025-11-19
> - **URL:** https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Subresource_Integrity (+ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Integrity-Policy, https://raw.githubusercontent.com/mdn/browser-compat-data/main/http/headers/Integrity-Policy.json, https://scotthelme.co.uk/integrity-policy-monitoring-and-enforcing-the-use-of-sri/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the two MDN pages and the compat JSON read in full; Helme's post read through a summarising fetch; the W3C SRI specification itself not read
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (MDN prose is CC BY-SA 2.5 and browser-compat-data is CC0, but notes are kept short)

## Summary
SRI is the pinning control S-510 says vendor scripts defeat. A `<script>` or stylesheet tag carries one or more `sha256`/`sha384`/`sha512` hashes; if the fetched file matches none, the browser refuses it. Since 2025 a page can also **require** SRI with the `Integrity-Policy` response header, and audit first with `Integrity-Policy-Report-Only`, which reports every script loaded without integrity metadata. Support (per MDN compat data): Chrome 138, Safari 26, Firefox 145 (partial: reports are not sent). The pair gives a fully structural control for static scripts and a cheap inventory sensor for everything else; it cannot help with scripts whose content legitimately changes, which is exactly the gap S-510 fills with monitoring.

## Detailed notes

### SRI (MDN)
- Purpose: verify that a resource fetched from a third party (e.g. a CDN) has not been manipulated, a defence against a compromised host.
- Applies to `<script>` and `<link>` with `rel` of `stylesheet`, `preload` or `modulepreload`.
- Value: whitespace-separated list of `algorithm-base64hash`; allowed algorithms `sha256`, `sha384`, `sha512`. The browser uses only the **strongest algorithm present**; several hashes of the same algorithm are allowed, so a page can accept **alternate versions** of a file (the multi-hash example S-510 shows).
- Cross-origin SRI needs CORS: the server must send `Access-Control-Allow-Origin` and the tag needs `crossorigin="anonymous"`; without it SRI always fails (to stop SRI being used to probe cross-origin content).
- On mismatch: network error; the script is not executed, the stylesheet not applied.

### Integrity-Policy (MDN header page and SRI page)
- `Integrity-Policy: blocked-destinations=(script), endpoints=(…)` makes the browser **block** requests for those destinations that carry no integrity metadata, and block `no-cors` requests for them. `Integrity-Policy-Report-Only` lets them load but reports.
- Directives: `blocked-destinations` (`script`, `style`), `sources` (only `inline`, the default), `endpoints` (names from a `Reporting-Endpoints` header). Violations arrive as Reporting API reports of type `integrity-violation` with the document URL, the blocked URL and the destination.
- MDN recommends starting with the report-only header. MDN marks the feature "Limited availability" (not Baseline).
- Specified in the W3C Subresource Integrity draft, section "Integrity Policy".

### Browser support (mdn/browser-compat-data, `Integrity-Policy.json`)
- Header: Chrome 138 (Edge mirrors Chrome), Safari 26, Firefox 145 **partial** (reporting endpoints ignored; violations logged to console).
- `blocked-destinations=(script)`: Chrome 138, Firefox 145, Safari 26 (partial: module scripts blocked even when the import map provides integrity).
- `blocked-destinations=(style)`: experimental; Firefox 142 behind a preference only; not in Chrome or Safari.

### Helme, "Integrity Policy" (2025-11-19)
- Frames Integrity Policy as a way to **audit** which scripts load without SRI, with no code or agent on the page.
- Recommends report-only first (`blocked-destinations=(script), endpoints=(default)`), then adding integrity attributes to the flagged assets (e.g. with an SRI hash generator), then considering enforcement. Notes his company's reporting product supports it (vendor interest).

### Limits relevant to S-510 (from these sources and S-514)
- SRI suits files that change predictably; a vendor script reconfigured upstream (tag managers, marketing tools, the Optimizely snippet in S-512) breaks the hash or must be left unpinned. PCI's guidance (S-514) adds that **SRI fails silently** for the site owner; Integrity-Policy reporting partly closes that by reporting unpinned loads, not hash mismatches.

## Key quotes
1. (MDN, SRI) "the allowed prefixes are `sha256`, `sha384`, and `sha512`."
2. (MDN, Integrity-Policy) the header lets "website administrators … ensure that all resources the user agent loads (of a certain type) have Subresource Integrity guarantees."
3. (Helme) "it's best to start by gathering information before you consider any enforcing action."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-510: SRI lets a page list one or more checksums; a script matching none is not executed | Same: multiple hashes allowed; mismatch is a network error and the script does not run | ✅ confirmed |
| S-510: SRI "often isn't possible" for go-to-market vendor scripts | MDN does not discuss vendor scripts; PCI SSC (S-514) says SRI is not practical for scripts that change unpredictably | ✅ consistent (via S-514) |
| S-510's SRI example hashes | They are illustrative placeholders, not valid digests | — (illustrative only) |

## Relevance to our framework
- **Coverage: missing for the client's web code; covered in spirit for our own parts.** Security invariant 7 (tools pinned by digest or tool-list hash, refused on mismatch) and the pinned pack and image digests (security, Supply chain) are the same idea applied to what the factory loads. Nothing applies it to what the client's pages load.
- **(a) Pattern:** pin what can be pinned (SRI); require pinning by header (`Integrity-Policy`); use report-only as a free sensor for everything still unpinned.
- **(b) Lightest adoption:** a skill in the security add-on pack that, on a web app, proposes by pull request (i) `integrity` attributes for static third-party files and (ii) an `Integrity-Policy-Report-Only` header to the client's existing reporting endpoint, plus a script inventory file in the repo (S-514). No service change; the pull request is human-merged because it can break pages.
- **(c) Values:** serves *safe by structure* (the browser enforces, no model decides) and *borrow proven parts* (a web standard). Its limit is real: dynamic vendor scripts stay unpinned, which is where the monitoring lane of S-510 is still needed.
