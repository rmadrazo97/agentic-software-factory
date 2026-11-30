# Shai-Hulud and Shai-Hulud 2.0: self-replicating npm worms (CISA alert, GitHub's npm hardening plan, Datadog's 2.0 analysis)

> **Source record**
> - **ID:** S-349
> - **Author / org:** CISA (alert, 2025-09-23) · Xavier René-Corail, GitHub Security Research (blog, 2025-09-22) · Christophe Tafani-Dereeper and Sebastian Obregoso, Datadog Security Labs (analysis, 2025-11-25, updated 2025-12-04)
> - **Type:** article (government alert + vendor blog posts)
> - **Date:** 2025-09-22 to 2025-12-04
> - **URL:** https://www.cisa.gov/news-events/alerts/2025/09/23/widespread-supply-chain-compromise-impacting-npm-ecosystem (+ https://github.blog/security/supply-chain-security/our-plan-for-a-more-secure-npm-supply-chain/ and https://securitylabs.datadoghq.com/articles/shai-hulud-2.0-npm-worm/, read via its `.md` version)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for all three pages (the vendor reports CISA and Datadog link to, and the PostHog postmortem, were not followed)
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (copyrighted; the CISA alert is a US government work, but notes are kept short anyway)

## Summary
In September 2025 a worm called Shai-Hulud spread through npm by stealing maintainer tokens on developer machines and CI runners and using them to publish backdoored versions of the victims' other packages; CISA counted more than 500 compromised packages. A second wave, Shai-Hulud 2.0 (24 November 2025), backdoored 796 packages with over 20 million weekly downloads, ran from a `preinstall` script, harvested cloud credentials including from the instance metadata service, and installed a self-hosted GitHub Actions runner as a backdoor. GitHub's response plan moves npm publishing to trusted publishing, short-lived granular tokens and FIDO 2FA. Together the three sources show the threat a software factory faces every time an agent runs `npm install`: **install-time code runs with whatever credentials and network the machine has**, and the worm uses those credentials to reach the next victim.

## Detailed notes

### CISA alert (2025-09-23)
- A self-replicating worm, publicly known as Shai-Hulud, compromised over 500 npm packages.
- **Behaviour:** after access, it scanned the environment for secrets (GitHub personal access tokens; AWS, GCP and Azure API keys), sent them to an attacker endpoint and also uploaded them to a public GitHub repository named "Shai-Hulud". It then authenticated to npm as the compromised developer, injected code into that developer's other packages and published them.
- **Recommendations:** review all npm dependencies including transitive ones in `package-lock.json` / `yarn.lock`; search artifact repositories and caches for affected versions; pin to known-safe releases from before 2025-09-16; rotate all developer credentials immediately; require phishing-resistant MFA on developer accounts (GitHub, npm); block outbound connections to `webhook.site` and review firewall logs; remove unneeded GitHub Apps and OAuth apps and audit webhooks and secrets; enable branch protection, secret scanning alerts and Dependabot security updates.

### GitHub, "Our plan for a more secure npm supply chain" (2025-09-22)
- GitHub was notified on 2025-09-14. The worm spread by compromising maintainer accounts and injecting malicious post-install scripts; it stole several kinds of secrets, not only npm tokens.
- **Immediate response:** removed 500+ compromised packages; blocked uploads of new packages containing the malware's indicators of compromise, which stopped the self-replication.
- **Plan:** publishing limited to three paths: local publish with required 2FA, granular tokens with a 7-day lifetime, and trusted publishing (OIDC from CI). Supporting changes: deprecate legacy classic tokens; deprecate TOTP 2FA in favour of FIDO/WebAuthn; disallow tokens for publishing by default; remove the 2FA bypass for local publishing; expand the CI providers eligible for trusted publishing. No dates given; gradual rollout.
- Trusted publishing timeline cited: PyPI April 2023, RubyGems December 2023, crates.io July 2025, npm July 2025 (GA), NuGet September 2025.

### Datadog, "The Shai-Hulud 2.0 npm worm: analysis" (2025-11-25)
- **Scale:** identified 2025-11-24; 796 unique packages (1,092 versions), over 20 million weekly downloads; data of 500+ GitHub users from 150+ organisations exfiltrated (a lower bound); 14,000+ exfiltration repositories found via GHArchive.
- **Infection:** adds `setup_bun.js` and `bun_environment.js` plus a new **`preinstall`** script; installs the Bun runtime, likely to evade Node.js-focused monitoring.
- **Credential harvesting:** known credential files on disk (e.g. gcloud application-default credentials); downloads TruffleHog to hunt for secrets; calls the **cloud instance metadata service** on AWS, Azure and GCP to steal workload credentials (works in VMs, serverless and containers); reads cloud secret stores (AWS Secrets Manager, Azure Key Vault, GCP Secret Manager); dumps `process.env`.
- **Exfiltration:** creates a public GitHub repo with a fixed description using the victim's GitHub token; if none is available, it searches GitHub for other victims' exfiltration repos and reuses a stolen token from them.
- **Backdoor:** installs a **self-hosted GitHub Actions runner** named `SHA1HULUD` on the machine and a workflow deliberately vulnerable to command injection via discussion bodies, giving the attacker remote code execution through GitHub itself.
- **Propagation:** reads an npm token from `.npmrc`, validates it with `/-/whoami`, lists up to 100 of the user's packages, adds the preinstall script, bumps the patch version and runs `npm publish`. No command-and-control server needed: the worm copies itself.
- **Destructive fallback:** if it can neither exfiltrate nor propagate, it tries to shred the user's home directory.
- **Root cause notes:** "patient zero" appears to be a malicious commit in the `asyncapi/cli` repo, possibly via CI injection weaknesses; PostHog's postmortem describes its npm token being stolen through a malicious commit, i.e. CI pipelines were an entry vector.
- **Defences named:** Datadog's open-source Supply-Chain Firewall (SCFW), which blocks known-malicious npm and PyPI packages at install time and can log every package installed; runtime detection rules on process trees.

## Key quotes
1. CISA: "A self-replicating worm—publicly known as "Shai-Hulud"—has compromised over 500 packages."
2. GitHub: "The software industry has faced a recent surge in damaging account takeovers on package registries, including npm."
3. GitHub: "We strongly encourage projects to adopt trusted publishing as soon as possible, for all supported package managers."
4. Datadog: "The worm is able to self-replicate without a connection to a command-and-control server, by reading its own content to propagate to further npm packages."
5. Datadog: "Set up a GitHub self-install worker on the compromised machine, so the attacker can use GitHub-native features to remotely execute code."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Default sandbox egress `package-mirrors` (factory-as-code, runtime) limits what a run can reach | The malicious code arrives *through* the package registry itself; an allowed mirror passes it on unless the mirror filters or delays new versions. Exfiltration then used GitHub (an allowed host in many setups) and the metadata service | ⚠️ egress allowlist needed but not sufficient: add version filtering at the mirror and block the metadata address |
| The sandbox holds no credentials (F-013, identity doc) | The worm's damage scales with credentials found on disk, in env vars and from the metadata service; a sandbox with none of these gives it nothing to steal or propagate with | ✅ supports the design |
| Identity doc: the network denies the cloud metadata address | Shai-Hulud 2.0 explicitly queries AWS, Azure and GCP metadata services | ✅ confirms this rule is load-bearing |

## Relevance to our framework
**Status:** primary incident evidence (government alert, registry operator, incident responder). It informs Q28 (what an agent's install step can do) and the factory's own CI and publishing.
- **(a) Preventing or containing compromise:** treat every dependency install inside a run as running attacker code. The sandbox already holds no credentials; add three cheap rules: (1) the metadata address is unreachable (already in the identity doc), (2) the package mirror applies a release-age cooldown and a known-malware blocklist (cf. S-351, SCFW), (3) lifecycle scripts are off by default where the package manager allows it, with an explicit allowlist. For the factory's own packs and tools, publish only via trusted publishing (no long-lived npm/PyPI tokens anywhere).
- **(b) Limiting blast radius:** the worm's propagation needed a publish token and a GitHub token on the same machine. Keep publish and forge credentials out of every run sandbox and out of CI jobs that install dependencies; never register self-hosted runners on long-lived machines that also run agents. Watch for the indicators the worm leaves (new public repos, new self-hosted runners, unexpected version bumps) as factory-level alerts.
- **(c) Keeping it light:** none of this needs new software for a solo client: a hosted mirror or proxy with a cooldown setting, `--ignore-scripts`/script allowlists, trusted publishing, and the existing no-credentials sandbox. SCFW is an optional open-source add-on, not a requirement.
