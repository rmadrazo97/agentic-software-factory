# Testcontainers: getting started (throwaway dependencies, random ports, wait strategies, Ryuk cleanup), supported container runtimes, the Docker Compose module, patterns for running tests inside a container (socket "wormhole" vs Docker-in-Docker), and Testcontainers Cloud

> **Source record**
> - **ID:** S-274
> - **Author / org:** Testcontainers project (AtomicJar); Testcontainers for Java documentation
> - **Type:** platform/repository: open-source library documentation + product page (folder: `platforms/`)
> - **Date:** living documents; the Compose module page lists `org.testcontainers:testcontainers:2.0.5`; current as retrieved
> - **URL:** https://testcontainers.com/getting-started/ ; https://java.testcontainers.org/supported_docker_environment/ ; https://java.testcontainers.org/modules/docker_compose/ ; https://java.testcontainers.org/supported_docker_environment/continuous_integration/dind_patterns/ ; https://testcontainers.com/cloud/ ; https://github.com/testcontainers/testcontainers-java/blob/main/LICENSE
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 all five pages were read through a summarising fetch (not raw text), so wording is paraphrased from summaries; the LICENSE was read directly. Not read: Testcontainers Cloud pricing and docs, language bindings other than Java, the Ryuk source
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (testcontainers-java is MIT; the websites state no license, so treated as copyrighted)

## Summary
Testcontainers is the most widely used way for **test code** to boot real dependencies (databases, brokers, browsers, whole Compose stacks) as throwaway containers: each container gets random host ports, readiness is checked with wait strategies, and a sidecar called **Ryuk** removes everything by label even if the test process is killed. It needs only a Docker-API-compatible endpoint, which can be local Docker, Podman, Colima, a remote `DOCKER_HOST`, or **Testcontainers Cloud** (containers run in a remote environment; a non-privileged agent on the laptop or CI runner). When tests themselves run inside a container (as an agent's would), the docs describe two patterns: mount the host Docker socket and use sibling containers (the "wormhole"), or Docker-in-Docker as a last resort. For an agent sandbox this means the client's integration tests will try to start containers, so the sandbox must offer a Docker endpoint, and the choice of endpoint is an isolation decision.

## Detailed notes

### Getting started
- Library with APIs to start real services in containers for local development and tests, instead of mocks or in-memory substitutes. Lifecycle: start containers before tests, point the app config at them, seed data, run tests; "Testcontainers takes care of destroying containers" whether tests pass or fail.
- Container ports map to **random free host ports** to avoid conflicts; containers can share a Docker network with static aliases.
- **Wait strategies** (built in, per-module, custom or composite) ensure the service is ready before use.
- **Ryuk**: a sidecar container that deletes labelled resources (containers, volumes, networks) after the run, reliably even on abnormal exit such as SIGKILL.
- Languages named: Java, .NET, Go, Node.js, Python, Rust, Haskell (the site also lists Ruby, PHP, Clojure, Elixir, Scala, native C).

### Supported runtimes (Java docs)
- Actively tested: Docker Desktop (macOS, Windows) and Docker Engine on Linux. Also documented: Testcontainers Cloud, Podman (macOS and Linux; rootless mode needs `TESTCONTAINERS_RYUK_DISABLED=true`), Colima, Rancher Desktop. Other Docker-API runtimes may work but are not in the main test workflow, and "not all Testcontainers features might be available".
- Docker host discovery order: `DOCKER_HOST`/`DOCKER_TLS_VERIFY`/`DOCKER_CERT_PATH`, then defaults, then Docker Machine. Overrides: `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE`, `TESTCONTAINERS_HOST_OVERRIDE`. Registry auth from `DOCKER_AUTH_CONFIG` or the Docker config file.

### Docker Compose module
- `ComposeContainer` (Compose V2; the older class uses deprecated V1) takes a compose file and `withExposedService(name, port, waitStrategy)` per service. Compose files need not publish ports: a small **ambassador container** proxies to the services, keeping the YAML reusable.
- Default wait: up to 60 s for the first mapped port of each exposed service; per-service strategies (listening port, command such as `redis-cli ping`, log message).
- Default mode runs Compose **inside a container** (no Compose install needed on dev or CI machines); local mode uses the machine's Compose binary. In containerised mode credential helpers do not work (use a config file with literal auths or local mode).

### Running tests inside a container
- **Wormhole (sibling containers):** mount `/var/run/docker.sock` into the test container and mount the source directory at the same path (`-v $PWD:$PWD -w $PWD`) so volume mounts resolve on the host. Testcontainers detects it is inside a container and uses the default gateway instead of `localhost`. On Docker Desktop set `TESTCONTAINERS_HOST_OVERRIDE=host.docker.internal`.
- **Docker-in-Docker:** described as a last resort, needed by some CI systems (Drone), using a privileged build image.

### Testcontainers Cloud
- Runs the containers in "on-demand cloud environments" instead of on the laptop or CI worker. Desktop: install the app and sign in, no local Docker daemon needed. CI: add the agent with a service-account token. Described as a non-privileged agent, no test code changes, works with public and private registries, supports parallel test runs. The page lists no prices (links to a pricing page; free sign-up). The page does not describe the underlying infrastructure or ownership.

## Key quotes
1. "Testcontainers takes care of destroying containers" (Getting started)
2. "This works reliably even when the test process exits abnormally." (Getting started, on Ryuk)
3. "The docker socket must be available via a volume mount." (Patterns for running tests inside a Docker container)
4. "Run your ever-growing test suite without scaling your CI, and speed it up by running tests in parallel." (Testcontainers Cloud)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-007: agents must run the client's own tests and boot the app | Many client test suites will call Testcontainers and expect a Docker endpoint; without one they fail or skip | ✅ adds a concrete requirement |
| S-238: a devcontainer's `dockerComposeFile` can start several services | Testcontainers is the test-time counterpart: it starts Compose stacks per test run with random ports and cleans up via Ryuk | ✅ complementary |

## Relevance to our framework
- **(a) Factory deployment per client size.** Not directly relevant.
- **(b) Agent sandboxes.** Every sandbox that runs client tests needs a **Docker-API endpoint**, and the endpoint decides isolation. Ranking for us: (1) a daemon *inside* the sandbox under Sysbox or a VM (S-273, S-270 Enterprise); (2) a **remote, per-run Docker endpoint** (`DOCKER_HOST` pointing at a throwaway VM or a Testcontainers Cloud-style service), which keeps the sandbox unprivileged and moves heavy containers off the agent host; (3) never the host socket wormhole, which gives the agent control of the host. Ryuk-style label cleanup should be part of our sandbox teardown too.
- **(c) Booting and testing client apps.** Prefer the client's existing test harness: if the repo uses Testcontainers or Compose, the agent runs those commands rather than inventing its own boot steps. The onboarding skill should detect Testcontainers usage and set `DOCKER_HOST` / `TESTCONTAINERS_*` variables for the sandbox type. Random ports and wait strategies are the patterns to copy for our own "boot the app" step so parallel agents do not collide.
- **(d) Thin and vendor-neutral.** The library is MIT and runtime-agnostic (any Docker API); Testcontainers Cloud is a SaaS option with unpublished pricing on the page read. Targeting the Docker API (not a vendor SDK) keeps us portable across local Docker, Podman, Sysbox and remote endpoints.
