# OpenAI "Sign in with ChatGPT": quickstart, "ChatGPT plan usage in your open-source app", "Self-hosted VMs", "Preview limitations" (+ cookbook "Integrating Sign in with ChatGPT in your open-source app")

> **Source record**
> - **ID:** S-482
> - **Author / org:** OpenAI
> - **Type:** platform/repository (official developer docs + cookbook article)
> - **Date:** unknown (preview; read 2026-11-30)
> - **URL:** https://developers.openai.com/siwc/quickstart ; https://developers.openai.com/siwc/token-sharing-open-source ; https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms ; https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations ; https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt (all read as `.md`); devkit repo https://github.com/openai/sign-in-with-chatgpt-devkit (not cloned)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: quickstart, overview, self-hosted VMs and preview limitations read in full; cookbook read to step 2; the sign-in, token-reference and Codex app-server sub-pages were not read; the interest form and any partner terms were not read
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
OpenAI now offers an official way for **third-party tools to run on a user's ChatGPT plan**: "Sign in with ChatGPT" (SIWC) with an optional **ChatGPT plan usage** permission, under which eligible **Plus and Pro** users authorise an app to make Responses API requests (or drive Codex app-server) against their plan allowance or credits, with no API key. At launch, plan usage is available to open-source projects, locally run personal projects and "selected private apps"; paid or remotely hosted apps must apply through an interest form, and identity-only sign-in is a limited trial for selected commercial partners. A self-hosted VM can carry a user's SIWC session, but host-level usage attribution and revocation are not yet available. This is the opposite of Anthropic's rule (S-478), which forbids third parties from routing requests through consumer plan credentials.

## Detailed notes

### What SIWC offers (quickstart, cookbook)
- Two capabilities: **identity** (verified account info for sign-up/sign-in) and **ChatGPT plan usage** (optional permission to complete eligible AI requests with the user's plan usage or available credits). Users grant it and manage app access and usage in ChatGPT settings; neither grants access to ChatGPT conversations.
- Availability: SIWC overall is a limited trial for selected commercial partners; "ChatGPT plan usage is available to all open-source partners and selected private clients". The cookbook says at launch plan usage covers open-source projects, personal projects that run locally, and selected private apps.
- The cookbook frames it as letting developers focus on the **harness** (tools, context and workflows around a model) while users "bring their existing plan to the tools they choose".

### How the open-source flow works (overview, cookbook)
- No client secret or partner API key: the app opens the browser with `client_id=dynamic_agent_client`, PKCE, an agent name hint and a persistent **host ID**; OpenAI registers a client during sign-in. Scopes include identity, `offline_access` and `resource.invoke` with `chatgpt.tokens.use.direct` against `https://api.openai.com/v1`.
- **Client vs host:** the client is what the user authorises (one per user and workspace); a host is where an instance runs (a laptop install or a self-hosted VM). One client can have several hosts sharing the same plan-usage settings and limits.
- For paid or remotely hosted apps: complete the interest form.

### Self-hosted VMs
- Create a stable host ID on the VM, complete OAuth locally with the same tool, transfer the protected credential file (client ID, access and refresh tokens) over a secure channel, and let the VM own refreshes.
- "Host-specific usage attribution and revocation of ChatGPT plan access for transferred sessions are not yet available."

### Preview limitations
- Responses API only, with `store: false` and `stream: true`; many fields unsupported; hosted tools (image generation, file search, Code Interpreter, computer use, hosted MCP/connectors, `tool_search`) unsupported. Codex app-server works over stdio with local shell, MCP tools and child agents; the app must refresh the OAuth token and restart app-server with it.

## Key quotes
1. "ChatGPT plan usage is available to all open-source partners and selected private clients." (Quickstart)
2. "If you're interested in offering it in a paid or remotely hosted app, complete the interest form." (Plan usage overview)
3. "users can bring their existing plan to the tools they choose" (Cookbook, intro)
4. "Host-specific usage attribution and revocation of ChatGPT plan access for transferred sessions are not yet available." (Self-hosted VMs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-004: "Codex … stays an MCP client", vendors are clients and the door is ours | Consistent; SIWC is a second route: a factory tool itself could consume a user's plan, if eligible | — new option |
| ADR-0003: people use their own tools; the factory never imposes one | SIWC would let a person bring their ChatGPT plan *into* a factory-run tool, not only use the factory from their own tool | — new option |

## Relevance to our framework
Our verdicts:

| Pattern | Verdict |
|---|---|
| (a) A person authorises our open-source CLI (running on their laptop) to use their Plus/Pro plan via SIWC | **Allowed with conditions**: open-source or locally run, Plus/Pro, preview limits (Responses API only, no hosted tools) |
| (a') Our hosted MCP server or chat gateway runs requests on a person's ChatGPT plan | **Not yet allowed by default**: paid or remotely hosted apps need OpenAI's approval via the interest form |
| A person moves their SIWC session onto a self-hosted factory VM for their own runs | **Allowed with conditions** (documented), but no per-host attribution or revocation yet |
| (b) A company's Business/Enterprise seats powering a third-party factory through SIWC | **Unclear**: docs name only Plus and Pro as eligible |
| (c) Unattended 24/7 lanes for a client company on one person's plan via SIWC | **Unclear / not intended**: plan usage is the person's; use service accounts or API keys (S-481) |

- **(a) Pattern:** a provider-sanctioned "bring your own plan" OAuth with a per-install host ID and user-set usage caps. It is the model to watch for a future door where a person lends their own plan to a factory run they started.
- **(b) Lightest adoption:** none in v1. Record it in the runner-seam notes as a possible credential type for the `session` lane only; revisit when OpenAI opens remotely hosted apps or Business plans.
- **(c) Values:** fits *doors, not a harness* and *everyone builds* (no API key for non-engineers); strains *seams, not vendors* (an OpenAI-only flow) and *safe by structure* (a person's refresh token on a factory VM, without per-host revocation).
