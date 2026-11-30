# Open-source licence compliance tooling: ScanCode Toolkit, OSS Review Toolkit (ORT) and the SCANOSS snippet scanner (+ ORT's AI usage policy)

> **Source record**
> - **ID:** S-447
> - **Author / org:** AboutCode (ScanCode Toolkit); OSS Review Toolkit project (Linux Foundation-hosted community, ORT); SCANOSS (snippet engine and Python client)
> - **Type:** platform/repository (open-source tools and their documentation)
> - **Date:** repositories as of retrieval: ScanCode last commit 2026-11-23 (latest tagged release in CHANGELOG v33.0.0rc1, 2026-05-14); ORT last commit 2026-11-29; SCANOSS CLI reports version 1.6.1 in its package docs
> - **URL:** https://github.com/aboutcode-org/scancode-toolkit (+ https://github.com/oss-review-toolkit/ort, https://github.com/oss-review-toolkit/ort/blob/main/AI_POLICY.md, https://github.com/oss-review-toolkit/ort/blob/main/website/docs/configuration/snippet-choice.md, https://github.com/scanoss/engine, https://github.com/scanoss/scanoss.py)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ READMEs, ORT `AI_POLICY.md`, ORT snippet-choice doc, ORT example licence classifications and rules, ScanCode `--license-policy` docs and SCANOSS package docs read from shallow clones. Not read: the SPDX and CycloneDX specifications themselves, FOSSA's or Black Duck's commercial snippet-scanning docs, and any accuracy benchmark for these tools. No tool was run.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes plus short quotes (ScanCode Apache-2.0 with CC BY 4.0 datasets; ORT Apache-2.0; SCANOSS engine GPL-2.0, Python client MIT)

## Summary
Three proven open-source tools cover the licence-compliance chain a consultancy needs when agents write code. **ScanCode Toolkit** detects licences, copyright notices and package metadata in source and binaries by comparing full licence texts rather than regexes, and writes JSON, SPDX or CycloneDX. **ORT** orchestrates the pipeline (analyze dependencies, download sources, scan, check advisories, evaluate policy-as-code rules, report SBOMs and notice files) and ships example rules that flag copyleft licences. Neither finds *unattributed copied snippets*, which is the specific AI-output risk (S-446, S-448): that needs a **snippet scanner** that matches code fingerprints against a knowledge base of public code. ORT integrates two (SCANOSS and FossID) and lets a human mark each match as the true origin or a false positive in a versioned `.ort.yml`. SCANOSS is open source and by default calls a free public knowledge-base API without an API key. ORT's own AI usage policy is a small working model of contributor rules: human sign-off, agents never merge without human review, and an `Assisted-by: <Provider> <Model>` commit trailer for substantial generation.

## Detailed notes
**ScanCode Toolkit (AboutCode)**
- Detects origin (copyrights), licences, package manifests, dependencies and vulnerabilities in source and binaries; command line or library; Windows, macOS and Linux; 30,000+ tests per commit.
- Claims the most accurate licence detection because it does a full comparison against a database of licence texts and rules, not only approximate patterns or machine learning.
- Outputs JSON, YAML, HTML, CycloneDX or SPDX, or a custom Jinja template; a companion server app, ScanCode.io, runs scripted scan pipelines.
- Used by the Eclipse Foundation, FSFE, FSF, ORT and ClearlyDefined, among others.
- `--license-policy FILE`: a YAML list of licence keys with labels (for example "Approved License"), attached to every detected file so a CI step can fail on unapproved ones.
- Licensing: Apache-2.0 overall, CC BY 4.0 for reference datasets.

**ORT (OSS Review Toolkit)**
- Pipeline tools: Analyzer (dependencies across package managers), Downloader (sources), Scanner (pluggable licence and copyright scanners), Advisor (security advisories), Evaluator (policy rules in Kotlin script plus licence classifications), Reporter (CycloneDX, SPDX, notices, visual reports), Notifier (email, Jira).
- Runs as CLI, library or in CI; Java 25+; recommended 8 GiB memory and 4 cores; Docker image with all tools.
- Example `license-classifications.yml` (derived from ScanCode's categories) groups licences into copyleft, strong-copyleft, copyleft-limited, permissive and public-domain, plus markers for "include in notice file" and "include source-code offer". Example rules raise `COPYLEFT_IN_SOURCE` and `COPYLEFT_LIMITED_IN_SOURCE` violations.
- *Snippet choice:* snippet scanners (ScanOSS, FossID) scrape public sources (GitHub, GitLab, Stack Overflow), classify snippets by author, version and licence, and report full or partial matches with a score, path, line range, purl and licence. ORT records them as `SnippetFindings`; because many are false positives, an operator records a choice (true origin) or marks all matches for a location as false positives in the repository's `.ort.yml`.

**ORT AI usage policy (`AI_POLICY.md`)**
- AI-assisted contributions welcome under normal rules; human oversight over the whole process; commits signed off by a human, not a bot.
- Contributors must review technical correctness, security and **licensing** of generated content and must not put credentials or proprietary data into public AI systems.
- Agentic systems must not merge or commit without explicit human review and approval; AI must not impersonate a human; AI-generated discussion content must be marked.
- Disclosure: code completion and formatting are exempt; for large generated portions, an `Assisted-by: <Provider> <Model>` trailer is recommended (SHOULD).

**SCANOSS**
- Engine (GPL-2.0) compares files against the SCANOSS knowledge base built by its mining tool; Python CLI/library (MIT) fingerprints source with "winnowing" and scans.
- Default API: the public OSS KB at `api.osskb.org`, which "does not require an API key". (We did not verify what exactly is sent; the CLI has a separate `fingerprint` command producing `.wfp` files, which suggests fingerprints rather than raw source.)
- Can also call ScanCode for dependency scanning.

## Key quotes
- ScanCode README: it "does a full comparison ... between a database of license texts and your code instead of relying only on approximate regex patterns".
- ORT snippet-choice doc: "ORT lacks a mechanism to control the snippets results: while some of these results are legitimate, others are false positives."
- ORT AI policy: "Automated or agentic systems MUST NOT merge or commit changes without explicit human review and approval."
- ORT AI policy: "contributors SHOULD include an `Assisted-by: <Provider> <Model>` trailer in their commit metadata."
- SCANOSS package docs: the default OSS KB API "does not require an API key."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-358 (c): "licence scan on every PR" as part of the honest client promise | Licence-text scanners (ScanCode, ORT) find declared licences and notices; they do not find unattributed copied snippets. Only snippet scanners (SCANOSS, FossID, commercial tools) do, with false positives needing human triage | ⚠️ "licence scan" must mean *both* a dependency/licence scan and a snippet scan, or the promise misses the AI-specific risk |
| S-324: agents record their origin with trailers (Copilot, Claude Code `Co-Authored-By`, Linux kernel rules) | ORT recommends `Assisted-by: <Provider> <Model>` for substantial AI generation | ✅ another project using the same trailer convention |

## Relevance to our framework
- **(a) Pattern:** **licence compliance as policy-as-code in the client's CI**: SBOM (SPDX or CycloneDX) of dependencies, a licence-policy file that fails on copyleft unless allowed, and a snippet scan whose human decisions are stored in the repo (`.ort.yml` snippet choices).
- **(b) Lightest adoption:** don't build anything. Ship one CI job template in the client's repo: ScanCode (or ORT if they already run Java tooling) for dependency licences and SBOM, plus SCANOSS for snippet matches on the PR diff, failing on a copyleft match and annotating others. Before using the public OSS KB, confirm with the client that sending fingerprints of their code to it is acceptable; otherwise self-host the engine or skip snippet scanning for that client. Add `Assisted-by` (or our existing session trailer, S-324) to agent commits.
- **(c) Values:** serves *borrow proven parts* (mature Apache-2.0 tools, standard SBOM formats), *safe by structure* (a CI gate, not a prompt telling the agent not to copy) and *the client owns it* (policy files, SBOMs and triage decisions live in their git). Strains *protect human attention*: snippet scanners produce false positives that a person must triage, so limit the snippet gate to copyleft matches above a score threshold and batch the rest into the PR brief.
