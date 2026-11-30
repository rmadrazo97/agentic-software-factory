# MCP Server Plugin for Jenkins (jenkinsci/mcp-server-plugin)

> **Source record**
> - **ID:** S-164
> - **Author / org:** Jenkins project (jenkinsci/mcp-server-plugin)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** unknown (living README; read at commit of 2026-11-26)
> - **URL:** https://github.com/jenkinsci/mcp-server-plugin (README.md read in full via shallow clone)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (README); source code not reviewed beyond the README
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes plus short quotes (MIT license)

## Summary
The MCP Server Plugin turns a Jenkins controller into an MCP server, so a coding agent can treat Jenkins CI as a tool: list and read jobs, **trigger builds with parameters**, follow the queue, page or regex-search build logs (also while a build is running), read **test results and flaky failures** in compact summaries, rebuild or **replay a Pipeline with a modified script**, and even **create a new sandboxed Pipeline job**. Authentication is the user's Jenkins API token, so the agent acts with Jenkins' normal permissions. For Q23 this is the concrete answer to "trigger CI (e.g. Jenkins) and read the result as a gate": the agent can start the project's existing pipeline, wait, read only the failing tests, and also create a project-specific pipeline if none exists.

## Detailed notes

### Transport, auth and operations
- Endpoints: Streamable HTTP `/mcp-server/mcp` (recommended), SSE `/mcp-server/sse` + `/mcp-server/message`, stateless `/mcp-server/stateless`; each can be disabled by system property. Based on the MCP Java SDK 0.17.2 (spec 2025-06-18).
- Auth: Jenkins API token sent as HTTP Basic; the README warns that Base64 is not encryption. Origin-header validation against the Jenkins root URL by default; an opt-in property weakens CSRF protection for anonymous clients and should stay off on reachable controllers.
- Operational features: `/mcp-health` (unauthenticated, 503 during shutdown with `Retry-After`), `/mcp-server/metrics` (authenticated connection stats), idle-session sweeping (default 30 min), keep-alive pings for SSE, graceful shutdown; guidance on Jetty and Nginx timeouts, including that a slow `triggerBuild` can hit a short proxy read timeout.
- Guardrails on log search: hard cap on lines returned (default 10,000), max regex length, and a per-line read budget against catastrophic backtracking; plain-text search has no budget.
- Example client configs: Cline, Copilot (VS Code), Windsurf (via `mcp-remote`), Cursor, Claude Code (`claude mcp add ... --transport http`), Goose.

### Tools
- Jobs: `getJob`, `getJobs`, `createPipeline` (new sandboxed Pipeline job from a script; parent folders must exist; errors if the name exists), `triggerBuild` (parameters as JSON; core and plugin parameter types, not file parameters; returns a queue item), `getQueueItem`, `cancelBuild`.
- Builds: `getBuild`, `updateBuild` (display name/description), `getBuildLog` (pagination, end-relative reads, cursors that let the agent resume reading a running build), `searchBuildLog`, `rebuildBuild` (same parameters and trigger causes; credited to the MCP caller), `getReplayScripts` and `replayBuild` (re-run a Pipeline with a modified script, subject to permissions and sandbox).
- Tests: `getTestResults` (default compact summary: counts, flaky count, one entry per failing test with class, name, message truncated to 512 characters and `age` = consecutive failing builds; full JUnit records on request), `getFlakyFailures` (tests that failed then passed on retry).
- SCM: `getJobScm`, `getBuildScm`, `getBuildChangeSets`, `findJobsWithScmUrl` (find the jobs that build a given repository URL).
- Management: `whoAmI`, `getStatus`, `getSystemLog`, `getLogRecorders`.
- Extensible: Java plugins implement `McpServerExtension` and annotate methods with `@Tool`/`@ToolParam` to add tools.

## Key quotes
1. "This plugin enables Jenkins to act as an MCP server, providing context, tools, and capabilities to MCP clients, such as LLM-powered applications or IDEs." (intro)
2. "Create a new sandboxed Jenkins pipeline job" (`createPipeline`)
3. "Returns a compact summary by default" (`getTestResults`)
4. "Base64 encoding is not encryption." (Authentication note)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| On CI failure, feed only the failure tail to the agent to avoid token waste (S-054, verification stage 2) | Jenkins MCP returns compact test summaries by default (failing tests only, messages truncated to 512 chars), tail reads of logs, regex search | ✅ consistent (the tool implements the pattern) |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** with `createPipeline` and `replayBuild`, the factory can propose a project-specific verification pipeline in the client's existing Jenkins, try it as a replay before committing a Jenkinsfile change, and leave the pipeline definition under human review. Rights should be scoped (a dedicated Jenkins user per factory, folder-level permissions) because the agent acts with the token's permissions.
- **(b) Choosing the method per project:** if a client already runs Jenkins, "trigger the existing job and read results" is the cheapest gate; `findJobsWithScmUrl` lets the onboarding agent discover which jobs build a repository instead of asking a human.
- **(c) Capturing and attaching evidence:** link the build URL, the compact test summary, flaky-failure list and `age` of failing tests in the PR or ticket as CI evidence; `updateBuild` can write the work-item ID into the build description for traceability in the other direction.
