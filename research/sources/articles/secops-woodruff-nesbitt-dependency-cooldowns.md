# Dependency cooldowns: "We should all be using dependency cooldowns" (William Woodruff) + "Package Managers Need to Cool Down" (Andrew Nesbitt)

> **Source record**
> - **ID:** S-351
> - **Author / org:** William Woodruff (blog.yossarian.net) · Andrew Nesbitt (nesbitt.io)
> - **Type:** article (two blog posts)
> - **Date:** Woodruff 2025-11-21; Nesbitt dated 2026-03-04 but visibly updated since (it cites releases up to August 2026)
> - **URL:** https://blog.yossarian.net/2025/11/21/We-should-all-be-using-dependency-cooldowns (+ https://nesbitt.io/2026/03/04/package-managers-need-to-cool-down.html)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for both posts (Woodruff's follow-up "cooldowns redux", cooldowns.dev and the per-tool docs were not read; version numbers below are as Nesbitt reports them)
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (copyrighted)

## Summary
Woodruff argues that most open-source supply chain attacks follow one shape: an attacker takes over a project (stolen credential or CI flaw), publishes a malicious version, and has only hours to days before scanners notice and the registry pulls it. A **cooldown**, refusing any version until it has been public for a set time, lets other people's scanners find the problem first. In his sample of 10 recent attacks, 8 had a window under a week; a 7-day cooldown would have blocked most and 14 days all but xz-utils. Nesbitt surveys the follow-through: within months, npm, pnpm, Yarn, Bun, Deno, uv, pip, Poetry, Bundler, Hex, mise and others shipped native release-age settings, so a cooldown can be enforced **at install time by the package manager** rather than only by update bots. S-126 covered the bot side (Renovate, Dependabot); this record covers the installer side, which is what an agent running `npm install` in a sandbox actually hits.

## Detailed notes

### Woodruff, "We should all be using dependency cooldowns"
- **Attack shape:** compromise (often weeks or months before), publish, the clock starts, users pick up the version via automatic updates or unpinned ranges, vendors detect and report, the registry removes it. The gap between publish and removal is usually hours or days.
- **Windows of opportunity table:** xz-utils about 5 weeks (outlier); Ultralytics phase 1 12 h, phase 2 1 h; tj-actions 3 days; chalk under 12 h; Nx 4 h; rspack 1 h; num2words under 12 h; Kong Ingress Controller about 10 days; web3.js 5 h. Follow-on waves such as Shai-Hulud are new windows.
- **Why cooldowns:** empirically effective against the majority of mass-impact attacks; free and easy (Dependabot `cooldown`, Renovate, or native package-manager settings such as pnpm `minimumReleaseAge`; uv `exclude-newer` was then an absolute cut-off only); they let vendors keep scanning while everyone else waits.
- **Limits:** not a panacea; supply chain security is a social trust problem. He estimates an 80–90% reduction in exposure. He wants package managers, as the ground truth, to enforce cooldowns directly, covering dependencies not added through automated flows.
- Footnote: long-lived, over-scoped credentials let attackers stage on their own timeline; trusted publishing shrinks that window but is not sufficient alone.

### Nesbitt, "Package Managers Need to Cool Down"
- **Framing (from Seth Larson's request):** every tool should support a global relative "exclude newer than 7d" setting, to bring response times for autonomous exploitation back to human speed.
- **JavaScript:** pnpm `minimumReleaseAge` (10.16, Sept 2025; covers transitive deps; `minimumReleaseAgeExclude`); Yarn `npmMinimalAgeGate` (4.10.0) with `npmPreapprovedPackages`; Bun `minimumReleaseAge` (1.3); npm `min-release-age` (11.10.0, Feb 2026) with `min-release-age-exclude` (11.17.0); Deno `--minimum-dependency-age`.
- **Python:** uv `--exclude-newer` with relative durations from 0.9.17 and per-package overrides; pip `--uploaded-prior-to` (26.0, absolute) with relative durations in 26.1; Poetry `solver.min-release-age` (2.4.0).
- **Ruby:** Bundler 4.0.13 `cooldown` (CLI flag, config, env var, or per source in the Gemfile, so private registries get no cooldown and need no exclude list; `--cooldown 0` as escape hatch; lockfile-pinned versions bypass it). gem.coop serves a `/cooldown` index that holds new gems back 48 hours, putting the delay **in the index** so clients need no change.
- **Others:** Cargo `-Zmin-publish-age` unstable, opting in to a newer version records it in the lockfile instead of using an exclude list; Hex `cooldown` lifts automatically when the locked version is retired or has an advisory; mise global `minimum_release_age` across all tool backends; VS Code extension auto-update delay (2 hours default); Go, Composer, Dart, conda still open; nothing found for Maven, Gradle, SwiftPM.
- **Update tools:** Renovate `minimumReleaseAge`; Mend Renovate defaults npm to 3 days; Dependabot cooldown with a 3-day unconditional default from dependabot-core 0.390.0, security updates bypass it and Dependabot passes `minimumReleaseAge=0` to pnpm/Yarn on security PRs; Snyk uses a fixed 21-day cooldown on automatic upgrade PRs.
- **Checking config:** zizmor `dependabot-cooldown` audit; StepSecurity PR check; pinact `--min-age` for GitHub Actions; git-pkgs/cooldown library across nine ecosystems.
- **Language vs. system package managers:** on npm, PyPI and RubyGems publishing equals worldwide distribution in seconds; distributions (Debian, Fedora, Homebrew) put a human review and build step in between. Cooldowns retrofit a review window onto ecosystems that never had one.
- **Pitfalls:** relative durations (security) vs absolute timestamps (reproducibility); timezone skew; which timestamp counts as "published" (Dependabot's Actions cooldown uses the tag's commit date, so an old tag released yesterday passes); npm's publish times are only in the full packument, so cooldowns cost larger metadata downloads.
- Fourteen different config names for the same feature across tools.

## Key quotes
1. Woodruff: "Dependency cooldowns are a free, easy, and incredibly effective way to mitigate the large majority of open source supply chain attacks."
2. Woodruff: "In the very small sample set above, 8/10 attacks had windows of opportunity of less than a week."
3. Nesbitt (summarising Larson): all tools should support a relative exclude-newer setting "to bring the response times for autonomous exploitation back into the realm of human intervention."
4. Nesbitt: "Five package managers in six months, which I can’t think of a precedent for in terms of coordinated feature adoption across competing tools."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-126: Renovate maintainers recommend 14 days; Dependabot default cooldown 3 days, security updates bypass | Nesbitt: Dependabot 3-day cooldown is the unconditional default as of dependabot-core 0.390.0; security updates bypass it. Woodruff: 14 days would have blocked all but xz-utils | ✅ consistent |
| Default sandbox egress `package-mirrors` (factory-as-code, runtime) | Cooldowns can be enforced by the installer config or by the index/mirror itself (gem.coop `/cooldown`); a mirror without such a rule passes day-zero versions | ⚠️ our `package-mirrors` setting does not yet say the mirror enforces a release age |

## Relevance to our framework
**Status:** practitioner argument (Woodruff, a well-known supply chain security engineer) plus a careful cross-ecosystem survey (Nesbitt); version numbers not checked against each tool's docs.
- **(a) Preventing compromise:** make a release-age floor part of what `egress: package-mirrors` means: the factory's mirror (or the package-manager config the service writes into every sandbox) refuses versions younger than N days, default 7, for every install an agent runs, including transitive dependencies and tools installed via mise. This also defeats slopsquatting (S-350), because a freshly registered fake name is by definition young.
- **(b) Limiting blast radius:** enforce the floor **outside the agent's control**: at the mirror, or in config the sandbox cannot edit, so an injected agent cannot pass `--cooldown 0`. Keep a documented, human-only bypass for urgent security fixes (security lane), as Dependabot does.
- **(c) Keeping it light:** this is configuration, not a product: one line per package manager, or one mirror setting. For a solo client with no mirror, the service can write `.npmrc`/`pnpm-workspace.yaml`/`uv.toml` defaults into the sandbox image. It is the cheapest high-yield supply chain control we have found.
