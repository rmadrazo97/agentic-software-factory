# Rails as an "omakase" greenfield stack: Rails 7.2 new-app defaults (CI workflow, Brakeman, RuboCop, opt-in devcontainer), Rails 8.0 "No PaaS Required" (Kamal 2, Thruster, Solid Queue/Cache/Cable, SQLite in production, authentication generator) and Rails 8.1 Local CI

> **Source record**
> - **ID:** S-377
> - **Author / org:** Ruby on Rails core team (release posts by rafaelfranca; Rails 8.0 post by DHH, 37signals)
> - **Type:** platform/repository (framework release notes)
> - **Date:** Rails 7.2: 2024-08-10 · Rails 8.0: 2024-11-07 · Rails 8.1: 2025-10-22
> - **URL:** https://rubyonrails.org/2024/8/10/Rails-7-2-0-has-been-released · https://rubyonrails.org/2024/11/7/rails-8-no-paas-required · https://rubyonrails.org/2025/10/22/rails-8-1 (+ https://guides.rubyonrails.org/8_0_release_notes.html)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (three release posts and the 8.0 release-notes guide). Note: none of these pages lists every file `rails new` generates, and the 8.0 guide does not state in so many words that the Solid adapters are enabled by default in new apps; notes below say only what the pages say
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (Rails is MIT-licensed; the blog posts' license is not stated, so treated as copyrighted)

## Summary
Over three releases Rails turned `rails new` into an opinionated, one-command path from empty folder to a deployable, CI-checked app with few moving parts. 7.2 made a GitHub CI workflow, Brakeman security scanning and RuboCop style rules defaults for new apps, and added an opt-in devcontainer. 8.0 argued that a PaaS is unnecessary: apps ship preconfigured with Kamal 2 and a production Dockerfile with Thruster, and the "Solid" adapters replace Redis for jobs, cache and pub/sub, with SQLite production-ready. 8.1 added a local CI DSL (`config/ci.rb`, `bin/ci`) whose passing run can sign off a PR via `gh signoff`. It is the clearest example of a framework shipping the "boring", single-database, monolith-first defaults (S-374) plus security and CI gates from the first commit.

## Detailed notes

### Rails 7.2 (Aug 2024): what new apps get
- Default for new apps: a **GitHub CI workflow**, **Brakeman** security scanning, **RuboCop "omakase"** style rules, PWA files, a browser-version guard.
- YJIT on by default on Ruby 3.3+.
- **Dev container is opt-in:** `rails new --devcontainer`, or `rails devcontainer` for an existing app.

### Rails 8.0 (Nov 2024): "No PaaS Required"
- **Argument:** deploying a web app got hard enough that many people pay a PaaS a large premium; open source should solve it instead.
- **Deploy:** preconfigured for **Kamal 2** to deploy to any VM or own hardware; `kamal setup` provisions a fresh Linux server. Default **Dockerfile** builds a production image and now includes **Thruster** (in front of Puma: X-Sendfile, asset caching, compression; no Nginx needed). **Kamal Proxy** replaces Traefik: zero-downtime deploys, automatic Let's Encrypt TLS, several apps per server. Secrets from password managers (1Password, Bitwarden, LastPass).
- **Solid adapters** (database-backed, no Redis): *Solid Queue* for jobs (`FOR UPDATE SKIP LOCKED` on Postgres/MySQL; works on SQLite; runs in Puma or `bin/jobs`; ~20M jobs/day at HEY); *Solid Cache* (disk not RAM; Basecamp runs 10 TB with a 60-day window, P95 render times halved); *Solid Cable* for Action Cable pub/sub.
- **SQLite in production:** fixes for WAL mode and IMMEDIATE transactions; real-world use in thousands of self-hosted ONCE installs.
- **Propshaft** becomes the default asset pipeline.
- **Authentication generator:** `bin/rails generate authentication` creates session-based auth (User, Session, PasswordsMailer, SessionsController, an Authentication concern). Sign-up is deliberately left to the app.

### Rails 8.1 (Oct 2025): Local CI and more
- **Local CI:** a default CI declaration DSL in `config/ci.rb`, run by `bin/ci`, with `step`s; the example runs setup, RuboCop, security audits (bundler-audit, importmap audit, Brakeman), tests and seed replant. Motivation: HEY's suite (30,000+ assertions) took over 10 minutes in cloud CI and runs locally in 1m 23s (Framework Desktop) or 2m 22s (M4 Max).
- Optional `gh signoff` (with the `basecamp/gh-signoff` extension) lets a passing local run mark the PR as signed off for merge.
- Also: Active Job Continuations (resume long jobs after a deploy restart), structured `Rails.event` reporting, Markdown rendering, Kamal reading Rails encrypted credentials, deprecated associations, and Kamal 2.8 deploying without a remote registry by default.

## Key quotes
- 7.2: "Add GitHub CI workflow by default to new applications."
- 8.0 guide: "Rails now comes preconfigured with Kamal 2 for deploying your application."
- 8.1: "getting rid of a cloud-setup for all of CI not just feasible but desirable"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief's framing "Rails new with its Solid defaults" | 8.0 post/guide describe Solid Queue/Cache/Cable as the replacements shipped in Rails 8; the guide does not literally say "enabled by default in new apps" | ⚠️ plausible but not stated verbatim in what we read |

## Relevance to our framework
- **(a) Idea to first spec:** the auth generator deliberately stops at sign-in and leaves sign-up to the app: a good model for the spec interview, which should ask only the product-specific parts (who can sign up, roles) and take the rest from the pack.
- **(b) Stack and scaffold:** Rails is close to a ready-made **stack pack**: one command yields app, Dockerfile, deploy config, CI workflow, security scanner and linter. A factory stack pack can *wrap* `rails new` (pinned version, `--devcontainer`) and add only what Rails lacks: AGENTS.md, a `verify` skill that calls `bin/ci`, and factory policy. This is the "reuse proven tools, don't write framework code" pattern in its purest form.
- **(c) First deploy and handover:** `config/ci.rb` is a **single, declarative verify recipe** the same in the sandbox, on a laptop and in GitHub Actions; the pack's `core:verify` can call `bin/ci` and nothing else. Kamal plus a single VM and SQLite/Postgres gives a cheap, no-PaaS first deploy path. The `gh signoff` idea (local run attests to a PR status) is relevant to our merge tiers, but in an unattended factory the sign-off must come from the sandboxed run, not from a developer laptop.
