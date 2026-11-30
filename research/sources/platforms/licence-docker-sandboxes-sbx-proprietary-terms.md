# Docker Sandboxes (`sbx`): licence and terms of use (sbx-releases LICENSE, Sandboxes FAQ and install docs, Docker Subscription Service Agreement, Product Schedule, Terms of Use, Docker Desktop licence page)

> **Source record**
> - **ID:** S-559
> - **Author / org:** Docker, Inc.
> - **Type:** platform/repository (release repository + product docs + legal terms) (folder: `platforms/`)
> - **Date:** sbx-releases last commit 2026-10-05; Docker Subscription Service Agreement and Product Schedule "Last updated" 2026-08-26; Terms of Use effective 2026-08-26; docs pages undated
> - **URL:** https://github.com/docker/sbx-releases (`LICENSE`, `README.md`, shallow clone); https://docs.docker.com/ai/sandboxes/faq/ ; https://docs.docker.com/ai/sandboxes/install/ ; https://docs.docker.com/ai/sandboxes/get-started/ (read as `.md`); https://www.docker.com/products/docker-sandboxes/ ; https://www.docker.com/legal/docker-subscription-service-agreement/ ; https://www.docker.com/static/Docker_Product_Schedule.pdf ; https://www.docker.com/legal/docker-terms-use/ ; https://docs.docker.com/subscription-billing/desktop-license/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 LICENSE, README, FAQ, install, get-started, Desktop licence page, Subscription Service Agreement (text extracted from HTML) and Product Schedule (PDF text) read in full. Product page and Terms of Use read through a summarising fetch tool. Not found: any click-through or end-user licence specific to `sbx` (the CLI was not installed or run, so whatever it shows at `sbx login` was not seen). The URL `docker.com/legal/docker-software-end-user-license-agreement` returned the Subscription Service Agreement. A Docker forum thread on sbx pricing was seen in search results but not read.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes only (Docker docs and legal terms are copyrighted), up to 5 short quotes

## Summary
`sbx` is **not open source**: the release repository's LICENSE is a bare "Copyright © 2026 Docker Inc. All rights reserved." and its README says "Proprietary — Docker Inc." Docker's FAQ says the `sbx` CLI and local sandbox compute are **free, including for commercial and professional work**, with cloud sandboxes on pay-as-you-go and **organisation governance (central network, filesystem and MCP policy, sign-in enforcement, audit logs) as a separate paid subscription**. `sbx` does not need Docker Desktop, and **is not tied to Docker Desktop's 250-employee / US$10M-revenue rule**: that threshold is written for Docker Desktop specifically. No public page states which licence agreement governs free `sbx` use. The Subscription Service Agreement, which governs Docker's paid "Services" and mentions "Local Sandbox" in its Product Schedule, grants use only "for Customer's internal business purposes" and bars transferring the Services to third parties. `sbx` also **requires signing in with a Docker account** and contacts Docker endpoints (auth, Hub, telemetry) to work.

## Detailed notes
**Licence of the binary (sbx-releases repository)**
- `LICENSE` (152 bytes): copyright notice, all rights reserved, Docker trademarks. No grant of rights.
- README "License" section: "Proprietary — Docker Inc." The repository holds only README, LICENSE and SECURITY; releases are binaries (Homebrew cask, WinGet, apt `docker-sbx`, `.deb`, `.rpm`, `.msi`), plus release-candidate and nightly channels.

**Pricing and commercial use (Sandboxes FAQ, product page)**
- FAQ "Is Docker Sandboxes free? Can I use it commercially?": the CLI and local sandbox compute are free, including commercial and professional work; cloud sandbox compute is pay-as-you-go; model-provider charges are separate.
- Organisation governance for local sandboxes (central policies, sign-in enforcement, audit logs) requires a separate paid subscription via Docker Sales. When it is active, only organisation allow rules grant access; local `sbx policy` allow rules stop applying, local deny rules still apply.
- Product page: local sandboxes free; cloud metered per second (Micro 1 vCPU/2 GB at $0.07/h up to XL 16 vCPU/32 GB at $1.12/h); governance and BYOC priced by sales. Docker Desktop is not required.

**Account and network dependency**
- Install docs: "You don't need Docker Desktop or Docker Engine to use `sbx`." Then `sbx login` (browser OAuth); for CI or headless use, sign in with a personal access token.
- FAQ "Why do I need to sign in?": a verified identity per sandbox, team features, and authenticating to Docker infrastructure.
- FAQ allowlist for restricted networks: `login.docker.com`, `hub.docker.com`, `api.docker.com`, two telemetry hosts, `registry-1.docker.io`, `auth.docker.io`, `dhi.io`, and an S3 diagnostics bucket. CLI telemetry (command, success, duration, OS, Docker username if signed in; not prompts or code) can be turned off with a setting or `SBX_NO_TELEMETRY=1`.

**Which terms govern**
- Terms of Use (effective 2026-08-26): cover the website, Hub anonymous access and "Services"; say Docker products and subscription offerings are governed by the Subscription Service Agreement (SSA) or other written agreements; Docker Desktop is licensed under the SSA. Sandboxes are not mentioned.
- SSA (last updated 2026-08-26):
  - "Services" = generally available cloud subscription software, services (including Agentic Platform Services and Docker AI Features) and downloadable components "ordered by Customer as set forth in an applicable Order Form". "Sandbox" = a Docker-provided runtime for workloads in a network- and filesystem-constrained environment. The Product Schedule defines "Local Sandbox" as a Sandbox placed on the Customer's local machine. Neither names `sbx` or says how free use is licensed.
  - Licence grant (§2.1): limited, non-transferable, non-sublicensable, during the Subscription Term, for the Customer's Users to run on-premises/local Services and use hosted Services "for Customer's internal business purposes".
  - Users: individuals authorised by the Customer; for paid tiers they may include the Customer's "consultants, contractors, and agents".
  - Restrictions include: no distributing, licensing, leasing, renting or otherwise transferring the Services to any third party; no use of no-fee accounts to provide services to an employer or commercial entity; no use as the basis of mission-critical or highly secure systems except as supported by Docker Hardened Images.
  - §3.1(d): with Sandboxes and AI agents, the Customer is responsible for configuring sandbox governance, permitted paths and network destinations, and managing users, keys and credentials. The Customer indemnifies Docker for claims arising from code an AI agent executes in a Sandbox.
  - Termination: automatic 12-month renewal; on termination the licence ends and use must stop. Docker may change the terms by posting them.
- Docker Desktop licence page: Desktop is licensed under the SSA; free for businesses with fewer than 250 employees AND under US$10M annual revenue, personal use, education and non-commercial open source; paid (Pro, Team, Business) for professional use in larger organisations, government entities, and commercial use beyond those limits. Docker Engine and Moby keep their open-source licences.

## Key quotes
1. "Copyright © 2026 Docker Inc. All rights reserved." (sbx-releases `LICENSE`)
2. "The `sbx` CLI and local sandbox compute are free to use, including for commercial and professional work." (Sandboxes FAQ)
3. "You don't need Docker Desktop or Docker Engine to use `sbx`." (Install docs)
4. "for Customer's internal business purposes, in accordance with and subject to the applicable Documentation and Entitlements." (SSA §2.1)
5. "Docker Desktop is licensed under the Docker Subscription Service Agreement." (Desktop licence page)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-259 / docs/runtime: `sbx` "free, not stated open source" | Free including commercial use (FAQ); LICENSE "All rights reserved", README "Proprietary" | ✅ confirmed, and now definite: proprietary, not open source |
| docs/runtime spike 1: "may a client run it commercially, and keep running it if we leave?" | Client's own commercial use: yes per the FAQ. Keep running if we leave: yes, under the client's own Docker account, but at Docker's discretion; the FAQ is not a licence and Docker can change terms. Running it for clients under our account: not addressed; the SSA grants internal business use only | ⚠️ partly answered: free commercial use confirmed; service-provider use is not |
| Brief: sbx falls under Docker Desktop's paid-subscription threshold | The 250-employee / $10M threshold is Desktop-specific; `sbx` needs no Desktop and is free per its FAQ. Governance features are a separate paid subscription | ❌ not in source for `sbx` |

## Relevance to our framework
**docs/runtime (`sbx` as the default local microVM sandbox).** `sbx` fails value 4's "proven open source" test on licence (proprietary binary) and passes on cost (free, commercial use allowed). For a client running the factory on its own laptop or VM, under its own Docker account, the FAQ supports free commercial use. Three things remain open: (1) no written licence for free `sbx` use was found, so the FAQ is our only evidence and Docker can change it; (2) for Line A, where we operate the factory on the client's VM for a fee, the SSA's "internal business purposes" and no-transfer clauses would apply if that is the governing text, and they fit only if the **client** is the account holder and we act as its contractor; (3) every install depends on Docker sign-in and Docker hosts, which affects air-gapped clients.
- **(a) Pattern:** use a free vendor runtime behind our own sandbox seam, registered to the client, with an open-source fallback ready.
- **(b) Lightest adoption:** keep `sbx` as the default only when the client signs in with its **own organisation Docker account** (never ours, never a personal no-fee account); record it in onboarding as a proprietary dependency the client accepts; ask Docker for a written statement for service-provider use before the first paid Line A install; keep E2B Embed (S-561) as the named fallback for clients that refuse, are air-gapped, or if Docker's terms change.
- **(c) Values:** serves *seams not vendors* (one adapter behind our interface) and *protect human attention* (free, local, nothing to run). Strains *borrow proven parts* (not open source) and *the client owns it* (they can keep running it if we leave, but only while Docker allows and with a Docker account). The recorded exception to values 4 and 9 in docs/runtime should stay until Docker's written answer.
