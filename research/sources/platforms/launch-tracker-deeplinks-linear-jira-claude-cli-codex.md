# Launching a person's local agent from a work item by link: Linear changelog "Deeplink to AI coding tools" (2026-02-26), Jira "Open a Jira work item in an AI coding tool" (+ Atlassian blog, 2026-06-16), Claude Code "Launch sessions from links" (`claude-cli://`) and Codex/ChatGPT desktop "Deep links" (`codex://`)

> **Source record**
> - **ID:** S-495
> - **Author / org:** Linear; Atlassian (Himanshu Singh and Evan Perlman for the blog); Anthropic (Claude Code docs); OpenAI (ChatGPT desktop app commands reference)
> - **Type:** platform/repository (changelog, help article, blog post, product docs)
> - **Date:** Linear changelog 2026-02-26; Atlassian blog 2026-06-16; Jira help page undated; Claude Code and OpenAI docs living, read 2026-11-30
> - **URL:** https://linear.app/changelog/2026-02-26-deeplink-to-ai-coding-tools ; https://support.atlassian.com/jira-software-cloud/docs/open-a-jira-work-item-in-an-ai-coding-tool/ ; https://www.atlassian.com/blog/development/deeplink-to-your-ai-coding-tool-from-jira ; https://code.claude.com/docs/en/deep-links (read as `.md`) ; https://learn.chatgpt.com/docs/reference/commands (read in https://learn.chatgpt.com/docs/llms-full.txt, "Deep links" section)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the Linear changelog entry (from the page HTML) and the Claude Code deep-links page; ✅ the "Deep links" section of the OpenAI commands reference read in full (chat, settings and plugin links); 🟡 the Jira help page and Atlassian blog were read only through a summarising fetcher
> - **Cited in:** —
> - **Agenda:** Q14, Q10
> - **Content policy:** notes only (copyrighted)

## Summary
The lightest launch in production is not an API at all: **a link on the work item that opens the person's own coding tool on their machine with a pre-filled prompt**. Linear (Feb 2026) launches Claude Code, Codex, Conductor, Cursor, GitHub Copilot, OpenCode, Replit, v0 or Zed from an issue with a prompt holding the issue ID, description, comments, updates, links and images, plus a per-user **prompt template** for standing instructions. Jira (June 2026) does the same from the Development panel; desktop apps open with the context pre-filled, while for terminal tools (Claude Code, Rovo Dev CLI) Jira shows a command to copy, and the agent fetches more context through Atlassian's MCP server. The vendors provide the hooks: Claude Code registers a `claude-cli://open?repo=…&q=…` handler that opens a terminal session in the person's local clone with the prompt **filled but not sent**, flagged "Prompt from an external link"; the ChatGPT desktop app's `codex://new?prompt=…&path=…` does the same for Codex and also does not send automatically. Nothing in these flows touches the person's model login: the click happens on their machine and their tool runs as usual.

## Detailed notes

**Linear: "Deeplink to AI coding tools" (changelog, 2026-02-26)**
- Framing: starting an issue used to mean creating a branch; now it means assembling context so a coding agent can take a first pass.
- Launch the preferred coding tool from an issue with a prefilled prompt containing the issue ID and context: description, comments, updates, linked references and images.
- Shortcuts: Cmd/Ctrl+Option/Alt+. for the most recent tool, W then O to pick, or the button next to the issue identifier.
- Supported tools: Claude Code, Codex, Conductor, Cursor, GitHub Copilot, OpenCode, Replit, v0, Zed.
- Prompt templates can add standing instructions (example: always produce a detailed plan before writing code). Tools and template are personal preferences.
- The same changelog page also lists Linear MCP-server changes (e.g. `create_issue` and `update_issue` merged into one `save_issue` tool); the deeplink entry itself does not mention MCP.

**Jira: "Open in coding tool" (help page and blog; summarised fetch)**
- Development panel > Open in coding tool > pick an agent; Jira remembers the last choice.
- Desktop apps (Codex, Cursor, GitHub Copilot, VS Code) open with the work item's context pre-filled; terminal tools (Claude Code, Rovo CLI) get a modal with a command to copy into the terminal.
- Context: summary and description (help page); the blog adds comments and linked resources, packaged through Atlassian's MCP; during the task the agent can pull more from Jira and Confluence through the Rovo MCP server, which the user optionally connects to the tool.
- Neither page addresses accounts, subscriptions or billing for the coding tools.

**Claude Code: "Launch sessions from links"**
- `claude-cli://open` with optional `q` (prompt, URL-encoded, max 5,000 characters), `cwd` (absolute path; network/UNC paths, `..` and invisible/bidi characters rejected) or `repo` (`owner/name`, resolved to the clone where the user last ran `claude`; otherwise the home directory). The branch is not changed.
- Clicking opens a new terminal window with Claude Code in that directory and the prompt in the input box; the user reads, edits and presses Enter. A deep link "never executes anything on its own"; a warning line "Prompt from an external link" stays until the prompt is sent or cleared, with a character count for prompts over 1,000 characters. Permission rules, `CLAUDE.md` and trust prompts apply as usual.
- Uses: runbooks, alerts and dashboards, READMEs, CI failure notifications. Can also be opened from a shell (`open`, `xdg-open`, `Start-Process`).
- Registration: written to user-level locations (macOS app handler, Linux `.desktop` file, Windows HKCU) the first time the user sends a prompt in an interactive session or starts agent view in a trusted folder. Admins can block it with `disableDeepLinkRegistration` in managed settings.
- GitHub Markdown strips non-http schemes, so on GitHub the link must be shown as text in a code block.
- The VS Code extension has its own `vscode://anthropic.claude-code/open` handler; Claude Desktop handles `claude://` links (including SSH sessions).
- Tip: keep long runbook prompts as a skill so the link's `q` only names it.

**Codex / ChatGPT desktop app: "Deep links"**
- The app keeps the `codex://` scheme for compatibility. `codex://new?prompt=…&path=…&originUrl=…` (at least one parameter) opens a new local chat; `path` must be an absolute local directory and becomes the workspace; `originUrl` matches a workspace by git remote URL.
- The prompt can mention a plugin (`[@Name](plugin://name@marketplace)`); if the plugin is not installed but available, Codex asks the user to install it and connect required connectors, then continue.
- The link "doesn't send the prompt automatically". Other links open settings, skills, scheduled automations, and plugin install pages (`codex://plugins/install/<name>?marketplace=…`).

## Key quotes
- "Starting an issue used to mean manually creating a feature branch. Now it means assembling the right context so your coding agent can take a first pass." (Linear changelog, 2026-02-26)
- "A deep link never executes anything on its own." (Claude Code, Launch sessions from links)
- "The prompt is populated but not sent until you press Enter." (Claude Code, Launch sessions from links)
- "It doesn't send the prompt automatically." (OpenAI commands reference, Deep links, start a chat with a plugin)
- "Jira opens a modal with the prompt ready to copy into your terminal in one action." (Atlassian blog, 2026-06-16, via summarising fetcher)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0003: people reach the factory through doors from their own tools | Trackers already launch the person's own agent from the work item, with the tracker's MCP server as the context channel | ✅ consistent; a fourth, link-shaped entry point to the same doors |
| Model access: the factory never sees a person's login | Deep links only open a local tool with a prompt; auth and billing stay in the tool (none of the sources mention accounts) | ✅ consistent |
| S-091: Conductor creates workspaces from GitHub/Linear issues | Linear lists Conductor among its launch targets | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** **"open in your agent" from the work item**: the item carries a link (or a one-line command) that starts the person's own tool, in their clone, with the item's brief pre-filled but not sent, and the tool talks back through an MCP server. The person stays in control (inert prompt, visible warning), the subscription pays, and no credential moves.
- **(b) Lightest adoption:** two thin pieces, both on existing surfaces. (1) The `factory start <item>` CLI verb (S-492, S-493): fetch the brief, then exec the chosen CLI with the factory MCP server and the brief as the first prompt. (2) Every item and every "Needs you" message shows a copy-paste `factory start <item>` line and, where the person's tool supports it, a `claude-cli://open?repo=<app>&q=<short pointer>` or `codex://new?path=…&prompt=…` link whose prompt only says "run /factory-start <item>" (a skill shipped in the CLI's skill pack fetches the full brief via MCP, keeping the URL short and under 5,000 characters, and keeping the brief out of URLs and logs). Like Linear, the template for that prompt is per person, and the factory adds no UI of its own: the link appears in the client's tracker or chat through the existing gateway.
- **(c) Values:** serves *doors, not a harness* and *protect human attention* (one click from the brief to a working session; Linear's plan-first template mirrors our plan gate). *Safe by structure*: deep links are inert until the person presses Enter, and the session's writes still go through server-side gates; the factory must never auto-send or use `-p` from a link. *Everyone builds* is only partly served: deep links need a local install and clone, so non-engineers keep the hosted `request` path (model-access, ADR-0003).
