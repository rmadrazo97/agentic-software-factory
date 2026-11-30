# First deploy, previews and rollback on a PaaS: Fly.io "Create an app with Fly Launch" and "Deploy an app"; Render "Preview Environments" and "Rollbacks"; Vercel "Environments" and "Instant Rollback"

> **Source record**
> - **ID:** S-383
> - **Author / org:** Fly.io; Render; Vercel
> - **Type:** platform/repository (vendor documentation)  (folder: `platforms/`)
> - **Date:** Vercel "Environments" last updated 2026-09-17, "Instant Rollback" 2026-07-07; Fly.io and Render pages undated
> - **URL:** https://docs.fly.io/launch/create + https://docs.fly.io/launch/deploy + https://render.com/docs/preview-environments + https://render.com/docs/rollbacks + https://vercel.com/docs/deployments/environments + https://vercel.com/docs/instant-rollback
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ Fly.io pages (Markdown versions) and both Vercel pages read in full; 🟡 Render pages read through a fetch summary (not line by line)
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted vendor docs)

## Summary
All three PaaS products make the first deploy a single command or a Git import, and each ships the three things a new product needs on day one: a production URL, a disposable environment per pull request, and a fast rollback. Fly's `fly launch` scans the source, generates a Dockerfile and `fly.toml` you own and commit, and **tells coding agents to run `fly launch` first rather than write a Dockerfile**. Render builds a full copy of the stack per pull request from a `render.yaml` Blueprint, with empty datastores and an expiry. Vercel creates a preview for every non-production push or PR, protects previews behind login by default, and documents how **AI agents can test protected previews**. Rollback on all three reuses an earlier build and does **not** roll back the database; Render and Vercel switch off auto-deploy after a rollback so the next push does not undo it.

## Detailed notes

### Fly.io: `fly launch` (create)
- Run from the source directory. For most frameworks it generates a Dockerfile and `.dockerignore`; "the generated Dockerfile is yours" to edit and commit. Existing Dockerfiles are usually kept. Some stacks (Elixir without Phoenix, Python without the main web frameworks) fall back to buildpacks, which Fly calls slow and brittle.
- **Agent note:** if you are scripting a launch or using a coding agent, run `fly launch` first and then edit the generated Dockerfile; writing one first can stop the scanner from generating one that fits the framework.
- Framework scanners are best for Phoenix, Laravel, Rails and Django (Fly staff specialise in them); some run the framework's own generator (`dockerfile-rails`, `@flydotio/dockerfile`, `mix phx.gen.release --docker`).
- The launch summary shows organisation (defaults to the personal org), app name (from the directory), region ("the fastest region for you"), machine size, Postgres and Redis (not requested by default), and offers to tweak settings on a web page.
- App names must be unique across Fly; `--name` sets one. `fly launch --no-deploy` prepares without deploying. A fully manual path exists (`fly apps create`, hand-written `fly.toml`, `fly deploy`).

### Fly.io: `fly deploy`
- First deploy creates one or two Machines per process group; with no process groups defined you get two for redundancy.
- Image source order: `--image` or `[build]` image, then `[build]` method, then `--dockerfile`, then a local `Dockerfile`.
- Public IPv6 and shared IPv4 are provisioned on first deploy when an HTTP service is configured.
- **Release command:** a one-off command in a temporary VM with the built release before it goes live, e.g. database migrations (no volume access).
- **Strategies:** `rolling` (default), `immediate`, `canary` (one new Machine, health-checked, then rolling), `bluegreen` (new Machines beside old ones; traffic moves once all pass health checks).
- **Smoke checks:** for about 10 seconds after start; a Machine crash-looping with a non-zero exit stops the deploy and shows a log excerpt.
- Setting a secret triggers a new deployment.

### Render: Preview Environments
- Enabled in the `render.yaml` Blueprint with `previews.generation: manual` (opt in per PR with `[render preview]` in the title) or `automatic` (every PR, opt out with `[skip preview]`).
- Updated on every commit; destroyed when the PR is merged or closed. `previews.expireAfterDays` deletes idle previews (no expiry by default).
- Copied datastores and disks **start empty**; seed them with `initialDeployHook`.
- Billed like normal services, prorated by the second; `previews.plan` sets smaller instance types (otherwise production plans are used).

### Render: Rollbacks
- Redeploys a recent successful deploy by reusing its build artifact. Rolls back start command, health check path, instance count, environment variables, image tag or digest, and which env groups are linked.
- Not rolled back: disks (kept across deploys; snapshots are separate), compute plan, custom domains, static-site headers and redirects, and platform changes such as runtime updates. The page does not discuss databases.
- **A dashboard rollback disables autodeploy**; an API rollback does not, so you must turn it off yourself.
- Only deploys whose artifact is still retained can be rolled back; retention count depends on plan.

### Vercel: Environments
- Three default environments: Local, Preview, Production. Each has its own environment variables; Pro/Enterprise add custom environments (e.g. `staging`).
- A preview deployment is created for each push to a non-production branch, each PR, and each CLI deploy without `--prod`; each gets branch and commit URLs, usually posted on the PR.
- **The first deployment of a new project is always production**, even from another branch or with `--target=preview`, and builds with production variables.
- Staging options: custom environment (Pro+), a preview branch with its own domain (all plans), or a staged production deployment promoted without rebuilding.
- Previews get `X-Robots-Tag: noindex`. New projects start with Standard Protection: viewing a preview needs a Vercel login with project access; production stays public.
- **Agents testing previews:** an agent cannot complete the Vercel login, so give it access via the Vercel MCP (`web_fetch_vercel_url`, or a temporary shareable link for Playwright), `vercel curl`, or a "Protection Bypass for Automation" secret sent in the `x-vercel-protection-bypass` header.

### Vercel: Instant Rollback
- Points production domains back to an earlier production deployment instantly; no rebuild.
- Env var changes made since are not applied; config may be stale; cron definitions follow the target deployment. The UI reminds you that external APIs and databases may have changed.
- **After a rollback, auto-assignment of production domains is turned off**: new pushes no longer go live until you "undo" by promoting a deployment (`vercel promote`).
- Hobby: roll back to the immediately previous deployment only; Pro/Enterprise: any deployment previously aliased to production. One rollback or promotion job per project at a time (`409 Conflict` otherwise).

## Key quotes
1. "If you're scripting a launch or using a coding agent, run `fly launch` first and then edit the generated Dockerfile." (Fly.io, Create an app)
2. "`canary`: boot a single new Machine, verify its health, and then proceed with a rolling restart strategy" (Fly.io, Deploy an app)
3. "Triggering a rollback in the Render Dashboard automatically disables autodeploys for the service." (Render, Rollbacks)
4. "The first deployment of a new project is always a **production** deployment." (Vercel, Environments)
5. "After a rollback, Vercel turns off auto-assignment of production domains." (Vercel, Instant Rollback)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/onboarding: the factory opens no live previews in v1; if the client's CI builds preview environments, they can be linked as review evidence | Render and Vercel build per-PR previews themselves, from Git, at no setup cost beyond config; Vercel documents agent access to protected previews | ✅ consistent, and shows a greenfield app can have previews from day one without the factory hosting them |
| docs/signals: a rollback is "a revert, or a redeploy of an older version" | Render and Vercel rollbacks redeploy an earlier artifact and then pause auto-deploy; the next normal deploy needs an explicit un-pause or promote | ⚠️ adds detail: after a rollback the factory's next merge will not ship until someone re-enables auto-deploy |
| S-241 (Railpack) / S-240 (buildpacks): detection produces a build plan | Fly scanners do the same but write a Dockerfile you commit; Fly calls buildpacks slow and brittle | ✅ consistent (another detector), ⚠️ differs on buildpacks |

## Relevance to our framework
- **(a) Idea to first spec:** the spec needs only one deploy decision from a human: which PaaS account (and so which org, billing and region). The app name, region and plan shown in Fly's launch summary are exactly the items to confirm with the founder; everything else is generated.
- **(b) Stack and scaffold:** the stack pack should **run the platform's own generator** (`fly launch --no-deploy`, a `render.yaml` Blueprint with `previews.generation`, or a Vercel Git import) and commit its output, rather than have an agent write deploy files from scratch; Fly says so for agents explicitly. Put migrations in a release command (Fly) or pre-deploy step, so a deploy gate exists from day one.
- **(c) First deploy and handover:** default to: production deploys on merge to `main`; previews per PR (Render with `expireAfterDays` and a small `previews.plan`, or Vercel previews with a bypass secret so verification agents can test them); a rolling or canary strategy with health checks; and a written rollback command. The handover to normal lanes must record that a rollback **pauses auto-deploy** on Render and Vercel, so AMS runbooks must include "re-enable/promote" after a fix, and that **no PaaS rolls back the database**, so schema changes need expand-then-contract (see S-387 on migrations and rollback).
