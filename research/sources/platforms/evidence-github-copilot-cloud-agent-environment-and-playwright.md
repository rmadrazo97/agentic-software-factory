# GitHub Copilot cloud agent: its Actions development environment (`copilot-setup-steps.yml`) and the default Playwright browser

> **Source record**
> - **ID:** S-163
> - **Author / org:** GitHub
> - **Type:** platform/repository: product documentation and changelog (folder: `platforms/`)
> - **Date:** changelog 2025-07-02; docs undated, current as retrieved
> - **URL:** https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/customize-the-agent-environment (source read from github/docs: `content/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/customize-the-agent-environment.md`); https://docs.github.com/en/copilot/concepts/agents/cloud-agent/mcp-and-cloud-agent ; https://github.blog/changelog/2025-07-02-copilot-coding-agent-now-has-its-own-web-browser/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the environment how-to read in full from source (reusable snippets such as the install-dependencies example and required-hosts list are not expanded in the source); the MCP concepts page and the changelog were read only for the Playwright, screenshot and approval passages; GitHub's newer "Browser use" and "Computer use" pages appear in the docs navigation but were not read
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes plus short quotes (GitHub docs content is CC BY 4.0; the changelog is copyrighted)

## Summary
GitHub's Copilot cloud agent (formerly "coding agent") works in an **ephemeral development environment**, by default a GitHub Actions runner, where it can build, run tests and linters. A repository customises that environment with a special workflow, `.github/workflows/copilot-setup-steps.yml`, containing a single `copilot-setup-steps` job whose steps run before the agent starts; only `steps`, `permissions`, `runs-on`, `services`, `snapshot` and `timeout-minutes` are honoured. The docs argue for deterministic pre-installation because letting the LLM discover dependencies by trial and error is slow and unreliable. The Playwright MCP server is configured by default, restricted to `localhost`/`127.0.0.1` in the agent's own environment, so the agent can start the app, browse it, take screenshots and share them in its pull request. This is the CI-native version of "start the service in a container and check it in a browser".

## Detailed notes

### Where sessions run
- Sessions run in a cloud sandbox, on GitHub Actions, or in a custom environment (a registered Linux machine or codespace). The setup-steps file applies to Actions sessions only.
- Copilot code review also runs in an ephemeral environment; it reuses `copilot-setup-steps.yml` by default or uses its own `copilot-code-review.yml`.
- Organisation owners can set the default runner type and whether repositories may override it.

### `copilot-setup-steps.yml`
- Looks like a normal workflow but must have one job named `copilot-setup-steps`; it only triggers if present on the default branch.
- Honoured settings: `steps`, `permissions` (keep minimal; Copilot gets its own token), `runs-on`, `services` (e.g. a database container for the app under test), `snapshot`, `timeout-minutes` (max 59). Other settings are ignored. Any `fetch-depth` on checkout is overridden.
- The file runs as a normal workflow when changed, so its success shows as a check on the PR that introduces it, and can be run manually from the Actions tab.
- If a setup step fails, Copilot skips the remaining steps and starts working with the environment as it is.
- Uses: preinstall tools and dependencies; larger runners (more CPU/RAM/disk, Azure private networking); self-hosted runners, with a recommendation for **ephemeral, single-use runners** (ARC or the Runner Scale Set Client) and network controls, and disabling the integrated firewall, which is incompatible with self-hosted runners; Windows development environment (firewall also incompatible, so self-hosted or private-networked larger runners recommended); Git LFS. Only Ubuntu x64 and Windows 64-bit runners are supported, not macOS.

### Browser and MCP defaults
- The GitHub MCP server (read-only token scoped to the current repository) and the Playwright MCP server are configured by default for cloud agent, automations and code review.
- Playwright "provides tools to read, interact with, and take screenshots of web pages" and by default only reaches the agent's own environment via localhost.
- Changelog (2025-07-02): with Playwright, Copilot can interact with a web app while changing it, reproduce bugs and validate its work, and "can even share screenshots of what it has done in its pull request".
- Warning on the MCP page: when work is delegated by @mention or assignment, Copilot calls configured MCP tools autonomously without approval, so only needed tools and access should be allowed.

## Key quotes
1. "Copilot can discover and install these dependencies itself via a process of trial and error, but this can be slow and unreliable, given the non-deterministic nature of large language models (LLMs)" (Preinstalling tools; product names expanded from template variables)
2. "We recommend that you only use Copilot cloud agent with ephemeral, single-use runners that are not reused for multiple jobs." (Using self-hosted runners; product name expanded)
3. "By default, it can only access web resources in the agent's own environment through localhost or 127.0.0.1." (MCP and cloud agent, on Playwright)
4. "Copilot can even share screenshots of what it has done in its pull request" (changelog, 2025-07-02)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Ephemeral environments run headless browser agents (Playwright) and capture screenshots into PRs (S-054) | Copilot's ephemeral Actions environment ships Playwright MCP by default and Copilot can share screenshots in its PR; "execution traces" are not mentioned | ✅ confirmed for screenshots; ⚠️ traces not mentioned |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** the factory can generate (and have a human approve) a per-project setup file in the CI system the client already uses, with `services` for databases/queues, so the agent's environment is deterministic. The "workflow runs as a check when it changes" trick is a good self-test for a generated harness: the harness proves itself in CI before any agent relies on it.
- **(b) Choosing the method per project:** a project already on GitHub Actions gets the cheapest route: ephemeral runner + service containers + localhost-only Playwright. Windows-only products need Windows runners; macOS/iOS is not supported here, so mobile iOS work must go elsewhere (S-160, S-162).
- **(c) Capturing and attaching evidence:** screenshots posted in the PR are the default evidence surface; restricting the browser to localhost is a sensible default for evidence runs (no accidental calls to production), widened deliberately per project.
