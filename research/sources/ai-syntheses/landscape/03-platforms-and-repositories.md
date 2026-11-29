# Platforms and Reference Repositories

> **Source card** · *Platforms & reference repositories*
> - **ID:** S-047
> - **Type:** Landscape (translated and restructured from the original source index): comparison table
> - **Covers:** Warp, Factory.ai, Mastra, GitHub Copilot, Cursor, Devin, 8090, Agentastic, Attractor, open-source blueprints
> - **Maps to:** Build-vs-adopt input for the harness/platform decision (D3)
> - **Overlaps:** None
> - **Reliability notes:** Vendor strengths and limits are opinions as of 2026; re-check before client use
> - **Status:** Content preserved; translated to English and reformatted

---

| Platform / tool | Core focus | Strengths | Limitations / risks |
|---|---|---|---|
| **Warp Factories** | Cloud factory infrastructure as code (model- and harness-agnostic) | Defined in Git; built-in online LLM scorers; self-improvement loops; data and inference sovereignty | Closed source; requires a cloud environment; oversized for individual developers |
| **Factory (Factory.ai)** | Fully agentic software lifecycle (specialized "Droids") | End-to-end coverage (triage, code, QA, security, AutoWiki); on-premise and air-gapped options | Direct SIEM integration and ZDR certifications not publicly documented |
| **Mastra Factory** | Open-source framework (TypeScript, Apache 2.0) for software factories | Factory server decoupled from repositories; swappable sandboxes, auth and models | Higher initial setup overhead than turnkey SaaS platforms |
| **GitHub Copilot Enterprise** | Autonomous coding agent built natively into GitHub | Deep integration with GitHub workflows, GitHub Actions and enterprise security compliance | Strong dependence on Microsoft/GitHub infrastructure; limited data-residency options |
| **Cursor Background Agents** | Background agents integrated with the IDE and terminal | High developer ergonomics; smooth local integration | No documented ZDR agreements or native SIEM integration |
| **Devin (Cognition)** | Managed autonomous development agent platform | Turnkey deployment; runs complex tests and maintains its own skills | Vendor lock-in through Cognition's quotas and ecosystem |
| **8090 / Agentastic** | Opposite specializations: regulated enterprise vs. local execution | *8090:* compliance for highly regulated companies. *Agentastic:* free local multi-agent environment on Mac/SSH | *8090:* very high cost ($1M+/year). *Agentastic:* limited to DIY local setups |
| **Attractor (StrongDM)** | Natural-language graph executor for "dark factories" | Open source (Apache 2.0); no human intervention required; validation against digital-twin universes | High token consumption (~$1,000/day per developer); risk of circular verification without oversight |
| **software-factory-26** | Reference repository for a skills-and-infrastructure-based factory | Clean separation of *method* (Markdown skills) and *machinery* (GitHub Actions, sandboxes with JS guards) | A reference template; needs adaptation for enterprise production |
| **Chipagosfinest/software-factory** | Blueprint for integrating agentic factories into the 2026 GitHub ecosystem | Uses GitHub Agent HQ, `.github/agents/` profiles and agentic workflows (`gh aw`) | Heavy dependence on GitHub features released in 2026 |
