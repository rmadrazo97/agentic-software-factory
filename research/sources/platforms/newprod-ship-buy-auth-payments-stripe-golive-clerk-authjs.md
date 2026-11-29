# Buy, don't build, auth and payments: Stripe "Go-live checklist" and "Skills for agents"; Clerk "Deploy your Clerk app to production"; Auth.js "Getting started" (now part of Better Auth)

> **Source record**
> - **ID:** S-384
> - **Author / org:** Stripe; Clerk; Auth.js / Better Auth Inc.
> - **Type:** platform/repository (vendor documentation)  (folder: `platforms/`)
> - **Date:** undated pages; Auth.js footer "© Better Auth Inc. - 2026"
> - **URL:** https://docs.stripe.com/get-started/checklist/go-live + https://docs.stripe.com/skills + https://clerk.com/docs/guides/development/deployment/production + https://authjs.dev/getting-started
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ Stripe pages read in full (returned as Markdown); ✅ Clerk production page read in full (Markdown version); 🟡 Auth.js page: only the notice and footer checked
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted vendor docs)

## Summary
Payment and identity vendors now package both the **test-to-live switch** and **agent guidance**. Stripe's sandbox and live modes are designed to behave the same, so going live is "mostly" swapping keys, plus a short checklist (pin the API version, handle every error type, register live webhooks that tolerate delay, duplicates and any order, recreate products by the same IDs, rotate keys, no keys in code). Stripe also ships **agent skills and a plugin** (`stripe agent setup`, or `npx skills add https://docs.stripe.com`) that install its current integration guidance and its MCP server into coding agents. Clerk's development instance works on shared credentials, but production **requires a domain you own**, DNS records, your own OAuth credentials for each social login, and swapping test keys for live keys; its docs carry explicit "For AI agents" steps that make the agent ask the user for the domain and keep live keys out of the agent's transcript. Auth.js now states it is part of Better Auth. Together these show which steps an agent can do (integrate in test mode) and which need a person (accounts, domain, live keys, OAuth apps).

## Detailed notes

### Stripe: Go-live checklist
- Sandbox and live environments are built to work "as similarly as possible"; switching is mostly a matter of swapping API keys.
- Checklist items:
  1. **Set the API version** (account default; pinned by the library in typed languages; set explicitly in dynamic languages; webhook payloads follow the account version unless set at endpoint creation).
  2. **Handle edge cases** with Stripe's test values plus incomplete, invalid and duplicate data; have a non-developer test it too.
  3. **Review API error handling** for every error type; separate a declined card (user-facing) from back-end errors.
  4. **Review logging:** log important data yourself as a backup to Stripe's request log, but store nothing sensitive (card data, PII).
  5. **Do not rely on test objects:** sandbox products, prices, coupons do not exist in live mode; recreate them with the same IDs.
  6. **Register production webhooks** and make the live endpoint handle delayed and duplicate events and no guaranteed order.
  7. Subscribe to the API announcements list.
  8. **Change and secure API keys:** rotate before launch in case keys leaked during development; no keys in code; follow the key best practices.
- The page opens by pointing agents to Stripe skills and `stripe agent setup`.

### Stripe: Skills for agents
- Stripe-maintained agent skills give coding agents current integration guidance ("based on the latest recommended practices").
- Recommended path: install the Stripe CLI, then `stripe agent setup`, which detects which agents you use and installs the plugin: it configures the Stripe MCP server, installs the skills and keeps them updated.
- Manual path: `npx skills add https://docs.stripe.com`; manual skills do not auto-update (`npx skills update -y`). For live account data, set up the Stripe MCP separately. A skills index is served at `https://docs.stripe.com/.well-known/skills/index.json`.

### Clerk: deploy your Clerk app to production
- Prerequisites: a domain you own; the ability to add DNS records on it; your own OAuth credentials for each social provider (development instances use shared credentials, which "are not secure" in production).
- Create a production instance (clone dev settings or start from Clerk defaults). SSO connections, integrations, paths and **users** do not copy over.
- Add the DNS records from the Domains page; a Cloudflare-proxied CNAME fails Clerk's DNS check (set "DNS only"); CAA records must allow Let's Encrypt or Google Trust Services.
- Swap `pk_test_`/`sk_test_` for `pk_live_`/`sk_live_` in the host's environment variables and redeploy; set `authorizedParties` (an origin allowlist; omitting it exposes the app to CSRF); consider a subdomain allowlist; then "Deploy certificates".
- **"For AI agents" instructions on the page:**
  - To create the production instance from the terminal, the agent must **ask the user for a domain they own**, confirm the linked app with `npx -y clerk@latest whoami --mode agent`, then run `npx -y clerk@latest deploy --domain <domain> --mode agent` and follow the JSON report's `nextAction`; `deploy status --wait` confirms completion.
  - Production keys go into the host's environment variables, not the local env file. On Vercel the agent may run the report's `hostSetup` command only after the user confirms the production project and has logged in to `vercel` themselves. On any other host, the agent must **not** pipe keys to the host CLI; the user runs `clerk env pull ... --instance prod --print` in their own terminal so the keys stay out of the agent's transcript, and adds them to the host.
  - Agents should install Clerk's skills with `npx skills add clerk/skills`.

### Auth.js
- The getting-started page states that the Auth.js project is now part of Better Auth and links a "Migrate to Better Auth" guide. The page we read gives no recommendation for new projects.

## Key quotes
1. "Switching between them is mostly a matter of swapping your API keys." (Stripe, Go-live checklist)
2. "Rotate your keys in case they've been saved somewhere outside of your codebase during development." (Stripe, Go-live checklist)
3. "This command automatically detects which agents you use, and runs the applicable commands." (Stripe, Skills for agents, on `stripe agent setup`)
4. "You will need to have a domain you own." (Clerk, Deploy to production)
5. "so the keys stay out of your transcript" (Clerk, Deploy to production, "For AI agents" note on production keys)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-211: `npx skills` is the CLI of the open agent skills ecosystem | Stripe distributes its skills through `npx skills add https://docs.stripe.com` and a `.well-known/skills/index.json` | ✅ confirmed (a real vendor uses it) |
| Q29 brief lists "Auth.js" as a buy option | Auth.js now says it is part of Better Auth | ⚠️ update: name Better Auth (self-hosted library) next to hosted Clerk / Supabase Auth |

## Relevance to our framework
- **(a) Idea to first spec:** the spec template gets a short "bought services" list (identity, payments, email) with the vendor chosen by a human. ASVS L1 is mostly auth (S-381), so "buy identity" removes most of the security baseline work.
- **(b) Stack and scaffold:** integrate in **test mode only**: Stripe sandbox keys, Clerk development instance. Load the vendor's own agent skills (Stripe's and Clerk's, via `npx skills`, pinned in the stack pack's lockfile per S-211) instead of writing our own payment skill. A sandbox run never holds live keys; it fits the identity design where the proxy injects credentials.
- **(c) First deploy and handover:** "go live" is a **human gate** with a vendor checklist: the founder creates the live accounts, owns the domain and DNS, registers OAuth apps, and enters live keys into the host's secret store (Clerk's own agent instructions already draw this line: the agent asks for the domain, the user moves the live keys); the factory then runs the vendor checklist items it can check (webhooks idempotent and order-independent, API version pinned, no keys in code, no test object IDs). Live keys and payment configuration stay on always-human paths in normal lanes.
