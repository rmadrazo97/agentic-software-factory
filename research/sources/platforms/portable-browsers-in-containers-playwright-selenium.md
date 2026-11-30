# Browsers in containers for agent testing: Playwright "Docker" docs (official images, root vs non-root and seccomp, `--ipc=host`, remote Playwright Server), Playwright MCP Docker image and isolation flags, and docker-selenium (Dynamic Grid, drain after N sessions, Helm chart with KEDA autoscaling)

> **Source record**
> - **ID:** S-276
> - **Author / org:** Microsoft (Playwright, Playwright MCP); SeleniumHQ (docker-selenium)
> - **Type:** platform/repository: open-source documentation and READMEs (folder: `platforms/`)
> - **Date:** living documents read from the default branches; current as retrieved
> - **URL:** https://playwright.dev/docs/docker (source: https://github.com/microsoft/playwright/blob/main/docs/src/docker.md) ; https://github.com/microsoft/playwright-mcp (README) ; https://github.com/SeleniumHQ/docker-selenium (README, and `charts/selenium-grid/README.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ Playwright `docker.md` read in full from source; Playwright MCP README read for its Docker, profile and configuration sections; docker-selenium README read for system recommendations, Dynamic Grid, Kubernetes, draining, shm and headless sections; chart README read for the autoscaling section. Not read: Playwright CI guides, browserless or other hosted browser services
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (Playwright, Playwright MCP and docker-selenium are Apache-2.0)

## Summary
Running browsers in containers is mature and fully open source. Playwright publishes **versioned Ubuntu-based images** with all browsers and system dependencies, recommends `--init` and `--ipc=host`, and distinguishes trusted end-to-end tests (root is acceptable, Chromium sandbox disabled) from untrusted browsing (non-root user plus a seccomp profile that re-enables the Chromium sandbox). A browser can also run as a **remote Playwright Server** in its own container while tests run elsewhere, which fits an agent sandbox that should not hold a browser; the server has no authentication. **Playwright MCP**, the browser tool many coding agents use, ships a Docker image (headless Chromium only) and flags for isolated in-memory profiles and an idle timeout that closes the browser. For scale, **docker-selenium** starts one container per browser session on demand (Dynamic Grid) and on Kubernetes autoscales browser nodes with KEDA from the pending-session queue.

## Detailed notes

### Playwright Docker docs
- Image (`mcr.microsoft.com/playwright`, plus Python, .NET and Java variants) includes browsers and their system dependencies but not the Playwright package. "intended to be used for testing and development purposes only"; not recommended for visiting untrusted websites.
- Tags: `vX.Y.Z` / `-noble` (Ubuntu 24.04), `-jammy` (22.04), `-resolute` (26.04). Pin the image version to the project's Playwright version, or browser executables will not be found. Alpine/musl is unsupported (Firefox and WebKit builds need glibc).
- Root by default, which disables the Chromium sandbox. For trusted E2E tests root is acceptable. For crawling/untrusted sites use a separate user (`pwuser`) and the provided seccomp profile (allows `clone`, `setns`, `unshare` to create user namespaces) so Chromium's sandbox works.
- Recommended flags: `--init` (avoid PID 1 zombie problems); `--ipc=host` for Chromium (otherwise it "can run out of memory and crash"); `--cap-add=SYS_ADMIN` only when debugging launch errors locally.
- **Remote connection:** run `npx playwright run-server --port 3000 --host 0.0.0.0` in the container; tests connect with `PW_TEST_CONNECT_WS_ENDPOINT=ws://...` or `browserType.connect()`. The server "has no authentication": anyone reaching the port controls the browsers; restrict the network, or serve at an unguessable `--path`. The client and server Playwright versions must match. A `hostmachine` alias lets the containerised browser reach servers on the host.
- noVNC: in Docker or Codespaces, the Dev Container `desktop-lite` Feature exposes a VNC web viewer to watch the browser, pick selectors and record tests.
- Build-your-own: e.g. `FROM node:… ; RUN npx playwright@X install --with-deps`.

### Playwright MCP
- Docker image `mcr.microsoft.com/playwright/mcp`; "The Docker implementation only supports headless chromium at the moment." Can be spawned per MCP client (`docker run -i --rm --init`) or run as a long-lived service on a port (e.g. 8931) that any MCP client reaches over HTTP.
- Profiles: persistent by default; `--isolated` keeps the profile in memory and discards it on close; `--storage-state` loads cookies/local storage into an isolated context; a persistent profile can be used by only one browser instance at a time, so parallel clients need `--isolated` or separate directories.
- `--idle-timeout`: closes the browser after a period without a completed tool call and relaunches it on the next call (default one hour for headless, never for headed).

### docker-selenium
- System recommendations: Docker Engine 26.1.4+, Compose v2.34+, Kubernetes v1.26.15+.
- Modes: standalone, hub and nodes, fully distributed (router, queue, distributor, event bus, session map, nodes).
- **Dynamic Grid:** "starts a Docker container in the background for each new session request", runs the test there, and throws the container away; configured with the images to use and the Docker daemon URI (toml). Works with Compose and across machines.
- `SE_DRAIN_AFTER_SESSION_COUNT=N` shuts a node down after N sessions so Kubernetes or Swarm replaces it with a fresh one.
- Kubernetes: YAML manifests and a Helm chart; the chart autoscales browser nodes with **KEDA** (Selenium Grid scaler) based on pending session requests, as Deployments or Jobs (KEDA ≥ 2.21.0 when using an existing install).
- Practical caveats: `--shm-size="2g"` to stop browsers crashing in containers; video recording, VNC/noVNC debugging, read-only root filesystem support, automatic cleanup of browser leftovers.

## Key quotes
1. "This Docker image is intended to be used for testing and development purposes only." (Playwright Docker docs)
2. "Using `--ipc=host` is recommended when using Chromium. Without it, Chromium can run out of memory and crash." (Playwright Docker docs)
3. "The Playwright Server has no authentication." (Playwright Docker docs, Remote Connection)
4. "The Docker implementation only supports headless chromium at the moment." (Playwright MCP README)
5. "Grid 4 has the ability to start Docker containers on demand" (docker-selenium README, Dynamic Grid)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-007: agents test client apps through the UI, not only unit tests | Browser containers are a solved, open-source building block; the open design choice is where the browser runs relative to the agent sandbox | ✅ consistent |

## Relevance to our framework
- **(a) Factory deployment per client size.** Not directly relevant, except that browser capacity is a separate pool to size (shared memory, CPU) on a VPS.
- **(b) Agent sandboxes.** Default: run the browser **inside the run's sandbox** from the pinned Playwright image (simple, no network exposure) for small installs; for scale, run browsers as a **separate per-run sidecar or pool** reached over WebSocket (Playwright Server, Playwright MCP over HTTP, or Selenium Grid), always on a private network with a per-run secret path, since none of these authenticate. Use `--isolated` profiles and idle timeouts so a waiting agent does not hold a browser. Apply the non-root + seccomp configuration whenever the agent browses outside the client's own app.
- **(c) Booting and testing client apps.** Pin browser image versions to the client's Playwright version (read from the lockfile during onboarding). Use the client's own E2E suite first; give agents Playwright MCP for exploratory checks against the booted app, and keep traces/videos as review evidence. For many parallel PR checks, the Selenium/KEDA pattern (container per session, scale on queue depth, drain after N sessions) is the reference.
- **(d) Thin and vendor-neutral.** All three are Apache-2.0 and self-hostable; no SaaS needed. Hosted browser services are optional, not required.
