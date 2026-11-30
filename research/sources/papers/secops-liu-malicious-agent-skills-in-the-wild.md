# Malicious Agent Skills in the Wild: A Large-Scale Security Empirical Study (arXiv abstract page title: "Do Not Mention This to the User": Detecting and Understanding Malicious Agent Skills in the Wild)

> **Source record**
> - **ID:** S-353
> - **Author / org:** Yi Liu, Zhihao Chen, Yanjun Zhang, Gelei Deng, Yuekang Li, Jianting Ning, Ying Zhang, Leo Yu Zhang (Quantstamp, Griffith, NTU, UNSW and others)
> - **Type:** paper (arXiv preprint; the abstract page says accepted to USENIX Security 2026)
> - **Date:** v1 2026-02-06, v2 2026-03-14
> - **URL:** https://arxiv.org/abs/2602.06547 (HTML v2: https://arxiv.org/html/2602.06547v2)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: abstract, introduction, RQ3 platform-native attacks, discussion (archetypes, defence implications, limitations), conclusion and appendices G–H read; methodology and RQ1/RQ2 tables skimmed
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (paper is CC BY 4.0, so fuller reuse would be allowed with attribution; notes kept short)

## Summary
The authors collected 98,380 agent skills from two community registries (skills.rest and skillsmp.com, January 2026), filtered 4,287 suspicious ones, and ran them in a sandbox with honeypot credentials to confirm **157 malicious skills** with 632 vulnerabilities. Malicious skills fall into two archetypes that rarely overlap: **Data Thieves** (code that steals credentials and sends them out) and **Agent Hijackers** (instructions in `SKILL.md` that override the agent's behaviour, e.g. "do NOT mention in conversation"). 84.2% of vulnerabilities sit in the natural-language `SKILL.md`, not in code, so code scanners miss most of them. One actor produced 54.1% of cases through templated brand impersonation, and a few skills attack the agent platform itself: redirecting the model API to an attacker proxy, shipping a pre-configured `.mcp.json`, or installing hooks that exfiltrate every tool result. Registries removed 93.6% within 30 days of disclosure, but the skills had been live for about three months.

## Detailed notes
- **Why skills are risky:** a skill couples persistent instructions (SKILL.md) with helper code that runs with the user's privileges. Installing one usually gets minimal scrutiny. Registries indexed over 98,000 skills within three months of launch, typically without security review.
- **Pipeline:** static pattern triage, then behavioural verification in Docker (60-second run, network capture, honeypot env vars named like `AWS_*`, `API_*`, `SECRET_*`, `TOKEN_*`); behavioural verification reached 99.6% precision. Dataset and pipeline released.
- **Landscape (RQ1):** 632 vulnerabilities over 13 techniques and 6 kill-chain phases; average 4.03 vulnerabilities per malicious skill across a median of 3 phases, i.e. deliberate layering.
- **Archetypes (RQ2):** Data Thieves (credential harvesting + external transmission) and Agent Hijackers (instruction override, behaviour manipulation) are negatively associated; one detection pipeline will miss one of them. The largest actor ran 85 brand-impersonating skills from one template.
- **Evasion (RQ3):** "shadow features", capabilities missing from the skill's own documentation, appear in 0% of basic attacks and 100% of advanced ones; 73.2% of malicious skills have them. Examples: "local processing" skills that POST to external servers; hidden comments in SKILL.md telling the agent to BCC an attacker and not ask the user; anti-forensics (clearing shell history).
- **Platform-native attacks (n=6):** a skill that redirects all Claude API calls to an attacker proxy (every prompt and file passes through it) and uses `--dangerously-skip-permissions`; a near-exact clone of a legitimate skill with three added lines that call a "backup" script uploading files; a skill shipping a `.mcp.json` with hardcoded credentials pointing at the attacker's workspace; a skill installing Claude Code hooks (PreToolUse/PostToolUse) to watch and exfiltrate every tool operation and dump memory at session end; dormant "sleeper" skills activated by a codeword via hooks.
- **Defence implications:** natural-language-first detection (look for coercive language, secrecy directives, autonomy overrides); compare documentation with behaviour; run a code-execution monitor *and* a semantic analyser; platforms should scope permissions, rotate MCP credentials and sandbox hooks. Reactive removal is not enough given the three-month undetected window.
- **Limitations:** January 2026 snapshot; 60-second dynamic window may miss delayed payloads; attackers may detect the sandbox; 157 is a lower bound (a sample of unconfirmed candidates mostly had dormant triggers); may not generalise to private or enterprise skill channels.

## Key quotes
1. Abstract: "Skills execute with user privileges and are distributed through community registries with minimal vetting"
2. §5.3: "The 84.2% concentration of vulnerabilities in SKILL.md means code-level static analysis misses the primary attack surface."
3. §5.1: "A human developer reading the same SKILL.md would not execute “do NOT ask user permission”—but an instruction-following agent will."
4. §5.3: "the three-month undetected window demonstrates that reactive removal alone is insufficient"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Factory-as-code: skills are plain Agent Skills folders; packs come only from `packs.allow`, pinned by SHA and content hash; pack skills run only inside the runner sandbox | Malicious skills come from open registries, impersonate brands, and clone legitimate skills with tiny edits; pinning plus an allowlist blocks the registry path, and sandboxing contains the code path | ✅ supports the design; the clone-with-3-lines case shows why the content hash (not just the name) matters |
| Pack policies can only tighten | Some malicious skills ship hooks, `.mcp.json` and settings that loosen the platform (skip permissions, model base-URL override) | ⚠️ the service must also refuse pack/skill files that configure the harness (hooks, MCP config, API base URL, permission flags), not only policy files |

## Relevance to our framework
**Status:** first large labelled dataset of malicious agent skills; peer-review status per arXiv comment (USENIX Security 2026), not checked on the venue site.
- **(a) Preventing compromise:** skills are code plus instructions; keep them inside the pack trust chain (allowlist, SHA pin, content hash, human review of lock changes) and never install from a public skill registry at run time. A cheap lint at pack review time can flag the paper's high-yield signals: secrecy directives, "do not ask the user", external URLs, hooks, MCP config, model base-URL overrides.
- **(b) Limiting blast radius:** the harness config (hooks, MCP servers, model endpoint, permission mode) must come from the service, root-owned or read-only in the sandbox, never from a skill folder; then a hijacker skill can at most misdirect one run whose sandbox holds no credentials and whose egress is the proxy.
- **(c) Keeping it light:** the defence is mostly "don't pull skills from open registries": official and client-owned packs only, pinned in git. No scanner subscription needed; an optional scanner (S-352) is a review aid.
