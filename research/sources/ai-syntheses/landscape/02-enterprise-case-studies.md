# Enterprise Case Studies

> **Source card** · *Enterprise case studies*
> - **ID:** S-046
> - **Type:** Landscape (translated and restructured from the original source index)
> - **Covers:** Engineering publications from Stripe, Ramp, Spotify, Uber, OpenAI and Anthropic
> - **Maps to:** Execution, Verification, Economics
> - **Overlaps:** The same companies are cited throughout `02-deep-dives/`
> - **Reliability notes:** Headline metrics need primary-source checks (9,000 PRs/week, >70% of PRs at Uber, 1M LOC at OpenAI)
> - **Status:** Content preserved; translated to English and reformatted

---

## 1. Stripe — Minions and Orbit

- **Systems:** *Minions* (one-shot execution agents), which evolved into *Orbit* (scaled workflows), plus the adversarial reviewer agent *Gru*.

**Infrastructure**
- Ephemeral developer environments (devboxes) on AWS EC2, pre-warmed and booting in under 10 seconds with Bazel caches and type checking ready.
- A harness forked from Goose, connected to an internal MCP server exposing 400+ corporate tools.
- `TEST.md` files in the repository guide the agent's deterministic test execution.

**Metrics and impact**
- Scaled from 1,000 to 9,000 agent-created and merged PRs per week on a Ruby monorepo of 100M+ lines.
- Sharp reduction in unit cost per change compared with local interactive use.

---

## 2. Ramp — Inspect

- **System:** *Inspect*, a background-agent platform for development and security.

**Infrastructure**
- Isolated Modal Sandboxes using gVisor microVMs; per-repository container images rebuilt automatically every 30 minutes.
- Direct Cloudflare integration for resolving test routes.
- Closed self-verification loop: running tests, querying Sentry and Datadog in real time, toggling feature flags and capturing UI screenshots.

**Metrics and impact**
- From 30% to over 50% of merged frontend and backend PRs are created automatically by agents.
- Autonomous bulk remediation of 100+ security vulnerabilities in a single pass, including critical insecure direct object reference (IDOR) flaws.

---

## 3. Spotify — Honk

- **System:** *Honk*.

**Infrastructure**
- Full architectural decoupling between the agent's execution environment and the CI verification service.
- A distributed fleet running on Spotify's global Fleet Management infrastructure.
- The agent container only performs local edits, pushes the branch to GitHub and delegates heavy validation (e.g. iOS builds) to the external CI system.

**Metrics and impact**
- 1,000 merged PRs every 10 days (previously took 3 months).
- 60–90% faster timelines for large-scale Java code migrations across thousands of repositories.

---

## 4. Uber Engineering

**Infrastructure**
- Large-scale infrastructure based on knowledge graphs (graph grounding) to shrink the per-turn context payload.
- A library of 3,600+ reusable SDLC skills, with 30,000+ executions per day.

**Metrics and impact**
- More than 70% of all PRs in the company are attributed to agent activity.
- Inference spend controlled with a formal 6-term cost equation to stay on the Pareto frontier.

---

## 5. OpenAI — Harness Engineering for Codex

**Infrastructure**
- Monolithic `AGENTS.md` files replaced with a ~100-line map pointing into a dynamically indexed `docs/` folder.
- Recurring documentation-maintenance agents (doc-gardening) and bug reproduction through recorded video runs.

**Metrics:** ~1 million lines of code shipped to production by a team of 3 engineers in a tenth of the estimated manual time.

---

## 6. Anthropic — Harness for Long-Running Agents

**Infrastructure**
- Two-agent pattern: an *initializer agent* (analyzes the environment and creates the plan) and a *worker agent* (executes the work iteratively).
- State externalized through `init.sh`, structured feature lists in `tests.json` (avoiding the accidental overwrites seen with Markdown) and handoff logs in `claude-progress.txt`.

**Metrics:** eliminated premature victory declarations; runs can last for days across multiple context resets.
