# How AI app builders start a product: default stacks, deploy paths and exit routes in v0, Bolt, Lovable and Replit Agent (official docs)

> **Source record**
> - **ID:** S-380
> - **Author / org:** Vercel (v0) · StackBlitz (Bolt) · Lovable · Replit
> - **Type:** platform/repository (official product docs)
> - **Date:** v0 docs pages lastUpdated 2026-11-27 · others undated (current at retrieval)
> - **URL:** v0: https://v0.app/docs/llms.txt (full-docs bundle; sections "Design systems", "Databases", "Deployments") · Bolt: https://support.bolt.new/building/supported-technologies · Lovable: https://docs.lovable.dev/tips-tricks/deployment-hosting-ownership and https://docs.lovable.dev/features/security · Replit: https://docs.replit.com/replitai/web-apps
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the listed pages were read in full (v0 only the relevant sections of its large docs bundle). Replit's docs pages we read do **not** state Agent's default language or framework, so that is missing; no pricing or plan-limit pages were read
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted)

## Summary
The four best-known "prompt to app" builders all start a new product on one fixed, opinionated stack and an integrated hosting + database path, then offer Git as the exit to normal engineering. v0 starts every chat on Next.js + shadcn/ui + Tailwind, deploys to Vercel, adds databases via Marketplace integrations (Neon, Supabase, Upstash, Vercel Blob), and for GitHub-backed projects publishes through a PR that respects branch protection and CI. Bolt is JavaScript-only (Node backends, any browser JS framework; no PHP or Python), with Bolt Cloud database/hosting or Supabase. Lovable uses one stack for every project (TanStack Start for projects from May 2026, React + Vite before; PostgreSQL via its built-in backend or Supabase), two-way Git sync, pre-publish security checks (RLS, secrets, dependencies), and documents exactly what you must take on if you leave. Replit Agent builds a full-stack web app by default with one-click hosting. For the factory, these are the "fast start" competitors whose output our factory may be asked to adopt, and they show that a single default stack plus graduation via Git is the market norm.

## Detailed notes

### v0 (Vercel)
- **Default stack:** "New v0 chats start with a Next.js app that uses `shadcn/ui` and Tailwind CSS." shadcn/ui is the default component system because it gives source code rather than a packaged library, which suits AI-generated code; v0 can generate other libraries and frameworks when asked. Custom design systems via a shadcn registry or an imported "design system" that v0 turns into a saved skill; docs advise keeping one design system and one framework stack per source.
- **Data:** one-click database integrations through the Vercel Marketplace (Upstash, Neon, Supabase, Vercel Blob; Snowflake for data apps).
- **Deploy:** projects deploy to Vercel; working branches get preview deployments, Publish promotes to production. First publish asks for project, visibility, domain, and (when used) whether to claim Stripe test sandboxes or Shopify dev stores.
- **Git path:** for GitHub-backed projects, Publish "creates or reuses a pull request, merges it into the chat's base branch, and waits for the production deployment"; branch protection applies; the branch menu shows CI and PR state and offers Review Code / Fix Build / Fix CI / Fix Conflicts; "Required reviews and other human approval rules must be completed in GitHub". Teams can restrict deploy sources with Vercel Deployment Policies.
- **Agent sandbox:** v0 can run shell commands in a sandbox (tests, platform CLIs such as Vercel and GitHub) under Ask / Auto / Full permission modes.

### Bolt (StackBlitz)
- **Languages:** focuses on JavaScript web technologies: Node.js backends and any front-end JS framework. PHP and Python backends are not supported. Mobile apps via Expo.
- **Data/hosting:** built-in database and hosting through Bolt Cloud, or connect Supabase.
- **Environment limits:** best in Chromium; in Safari, code view is read-only, no terminal, previews are hosted rather than in-browser; on mobile, no code view and no database UI.

### Lovable
- **One stack per project:** projects created from 13 May 2026 use TanStack Start (server code: SSR, server functions, API routes); older projects use React + Vite (static build). Backend and data: built-in backend (PostgreSQL-based, with auth, storage, edge functions) or Supabase.
- **Ownership and exit:** code, data and content belong to the user; Git sync (GitHub, GitLab, Bitbucket, two-way) on all plans; ZIP download on paid plans. Three setups: everything on Lovable (recommended), hybrid (Lovable for development, production pieces on managed platforms with Git as the bridge), fully self-managed. Backend migration is supported only to managed or self-hosted Supabase; moving just Postgres does not move auth, storage, realtime or edge functions. Export does not include database data or uploaded files.
- **What you take on if you leave:** dev environments, CI/CD and releases, production infrastructure/TLS/CDN, databases and backups, auth and data isolation, OAuth and secrets, AI provider accounts, security audits, monitoring and compliance. Recommended path: start on Lovable, sync code to Git, move components "only when you hit a real constraint".
- **Security baseline:** automatic checks before publishing (in the publish dialog), advanced whole-code checks on demand, dependency checks when packages change (also from synced Git pushes), auto-fix for safe findings (common RLS mistakes, vulnerable packages), optional Wiz scanning and Aikido AI pen-testing, scheduled scans on Enterprise. Docs call wrong RLS policies a common cause of data leaks and advise reviewing them before publishing.

### Replit Agent
- Web apps are the default output: "full-stack by default" with frontend, backend, API routes, database and server-side logic as needed; one-click publish with hosting and SSL handled by Replit; several artifacts (web, mobile, data app) in one project share one backend and database. The page does not name the language or framework.

## Key quotes
- v0: "New v0 chats start with a Next.js app that uses `shadcn/ui` and Tailwind CSS."
- v0: "Required reviews and other human approval rules must be completed in GitHub before you publish again."
- Bolt: "Bolt only supports JavaScript-based backends, so languages such as PHP or Python aren’t compatible."
- Lovable: "Move components only when you hit a real constraint, not a hypothetical one."
- Replit: "When you describe an idea to Agent, it builds a full-stack web application unless you specify a different artifact type."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet; Q29 is new) | — | — |

## Relevance to our framework
- **(a) Idea to first spec:** builders skip a written spec and iterate on a running preview. A factory can borrow the *preview-first* step for discovery (a throwaway prototype on the default stack to validate the idea), but the first spec should be written before the code that will be kept.
- **(b) Stack and scaffold:** every builder fixes **one default stack** (TypeScript/React family plus Postgres-as-a-service) and integrates hosting and DB provisioning; none lets the user pick freely. This supports a small catalogue of stack packs with one recommended default. shadcn-style "you own the source" component kits suit agents. Lovable's pre-publish security checks (RLS, exposed keys, dependencies) are a ready-made checklist for a stack pack's security baseline when the pack uses Supabase/Postgres RLS.
- **(c) First deploy and handover:** v0's GitHub-backed publish (PR → CI → branch protection → human reviews → deploy) is the same shape as our merge tiers, so a builder-started app can join the factory by switching it to GitHub-backed mode. Lovable's "what you take on if you leave" list is close to a **graduation checklist** for onboarding an app that started in a builder: CI/CD, backups, auth, secrets, monitoring, security audits. `core:onboard` should treat "imported from an app builder" as a known starting point with this checklist, not as an unknown brownfield app.
