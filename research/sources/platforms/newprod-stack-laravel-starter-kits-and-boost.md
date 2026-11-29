# Laravel docs: "Starter Kits" and "Laravel Boost" (AI guidelines, agent skills, MCP server, documentation API)

> **Source record**
> - **ID:** S-378
> - **Author / org:** Laravel (official framework documentation)
> - **Type:** platform/repository (official docs)
> - **Date:** unknown (pages are the Laravel 12.x docs; the site marks 12.x as an older version, with 13.x current, at retrieval)
> - **URL:** https://laravel.com/docs/12.x/starter-kits · https://laravel.com/docs/12.x/boost
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both 12.x pages). The 13.x versions were not compared
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (license of the docs pages not checked; treated as copyrighted)

## Summary
Laravel offers two pieces that together look like a vendor-built "stack pack". **Starter kits** (`laravel new` → choose React, Vue, Svelte or Livewire) generate a full app with authentication (Laravel Fortify: login, registration, password reset, email verification, 2FA on by default, rate limiting) or an optional WorkOS AuthKit variant (social login, passkeys, magic links, SSO), all as code the app owns rather than a dependency. **Laravel Boost** is a dev dependency whose `boost:install` writes agent guideline files (`AGENTS.md`, `CLAUDE.md`, etc.), installs Agent Skills matched to the packages in `composer.json`, and registers an MCP server that lets the agent read app info, logs, browser logs, DB schema, run queries, and search version-specific docs. Its explicit split between always-loaded *guidelines* and on-demand *skills* is a design choice we can copy.

## Detailed notes

### Starter kits
- Create: install PHP and the Laravel installer, run `laravel new my-app`, pick a kit; then `npm install && npm run build` and `composer run dev`.
- **Stacks:** React (Inertia 2, React 19, TypeScript, Tailwind 4, shadcn/ui); Svelte (Inertia 2, Svelte 5, TypeScript, Tailwind, shadcn-svelte); Vue (Inertia 2, Vue 3 Composition API, TypeScript, Tailwind, shadcn-vue); Livewire (Livewire 4, Tailwind, Flux UI; PHP-only, no SPA framework).
- **Ownership, not dependency:** all backend and frontend code lives in the app; "there is no need to update the starter kit itself".
- **Authentication via Fortify:** routes for login, registration, password reset, email verification, password confirmation, 2FA challenge; features toggled in `config/fortify.php`; 2FA (TOTP) enabled by default; login rate limit example 5/min per email+IP. Disabling a feature in the TypeScript kits requires removing route references because **Wayfinder** generates type-safe routes at build time and the build fails on dead references.
- **WorkOS AuthKit variant:** social auth (Google, Microsoft, GitHub, Apple), passkeys, Magic Auth, SSO; docs recommend disabling email+password so the app never handles passwords; WorkOS free up to 1M MAU (as stated on the page).
- **Community kits:** `laravel new my-app --using=vendor/kit` from Packagist; kit declares env vars in `.env.example` and post-install commands in `composer.json`.

### Laravel Boost
- Purpose: guidelines and skills so agents write Laravel code that follows current best practice, plus a documentation API (semantic search over 17,000+ pieces of Laravel-specific information, version-aware).
- Install: `composer require laravel/boost --dev`, then `php artisan boost:install` (pick agents: Cursor, Claude Code, Codex, Gemini CLI, GitHub Copilot, Junie). Generated files (`.mcp.json`, `CLAUDE.md`, `AGENTS.md`, `boost.json`, ...) may be git-ignored because `boost:install` / `boost:update` regenerate them; `boost:update` can run in Composer `post-update-cmd` so guidance tracks installed package versions.
- **MCP tools:** Application Info (PHP/Laravel versions, DB engine, packages, models), Browser Logs, Database Connections, Database Query, Database Schema, Get Absolute URL, Last Error, Read Log Entries, Search Docs.
- **Guidelines:** composable files loaded up front, per package and per major version (Laravel 10–12, Livewire 2–4, Inertia 1–3, Pest 3–4, Tailwind 3–4, Pint, Sail, Wayfinder, an "Enforce Tests" conditional guideline, ...). Custom ones in `.ai/guidelines/`; same path overrides a built-in. Third-party packages can ship `resources/boost/guidelines/core.blade.php`.
- **Skills:** Agent Skills format (`SKILL.md` with `name`/`description` frontmatter), installed automatically based on detected packages (e.g. `livewire-development`, `pest-testing`, `tailwindcss-development`); custom ones in `.ai/skills/<name>/SKILL.md`; packages can ship `resources/boost/skills/...`.
- **Guidelines vs skills:** guidelines are loaded upfront, broad, for core conventions; skills load on demand for detailed, task-specific patterns, to limit context bloat.
- Extensible to other agents via an `Agent` class implementing `SupportsGuidelines`, `SupportsMcp`, `SupportsSkills`.

## Key quotes
- Starter kits FAQ: "With full ownership of the code, you can tweak, customize, and build your application exactly as you envision."
- Boost: "Guidelines are loaded upfront when the AI agent starts" while "Skills are activated on-demand when working on specific tasks"
- Boost: "Loading skills only when relevant reduces context bloat and improves code quality."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet; Q29 is new) | — | — |

## Relevance to our framework
- **(a) Idea to first spec:** the starter-kit choice is a short, closed menu (UI flavour × auth provider); our spec interview for a new product can likewise ask two or three closed questions and take everything else from the pack.
- **(b) Stack and scaffold:** Boost is direct evidence for the **stack-pack shape** we want: (1) an official scaffolder generates owned code; (2) a pack adds AGENTS.md guidance, Agent Skills and a small dev-time MCP/CLI for logs, schema and errors; (3) guidance is **regenerated from the installed package versions** (`boost:update`), so it does not drift. A factory stack pack for Laravel should depend on Boost rather than re-write it. The `.ai/guidelines` override-by-path mechanism matches our "local wins over pack" rule.
- **Auth via proven services:** the kits show both paths a factory should offer by default: framework-native auth with 2FA and rate limiting on, or a hosted identity provider (WorkOS) so the app never stores passwords.
- **(c) First deploy and handover:** the generated guideline files are build outputs, not hand-written context, which suggests onboarding (`core:onboard`) should *detect and run* a framework's own agent-setup command where it exists, instead of drafting AGENTS.md from scratch. Note the tension with S-379: Vercel found always-loaded docs beat skills for framework knowledge, while Boost puts detail in skills; both keep core conventions always loaded.
