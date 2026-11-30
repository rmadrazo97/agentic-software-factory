# NVIDIA Auto Ontology

> **Source record**
> - **ID:** S-246
> - **Author / org:** NVIDIA (open source)
> - **Type:** platform/repository
> - **Date:** v1.3.0 (latest tag); main updated daily (last commit 2026-11-29)
> - **URL:** https://github.com/NVIDIA/auto-ontology (via X post https://x.com/techNmak/status/2126340380950229228)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ README, skills list and skill frontmatter, release tags, pyproject read; 🟡 docs/architecture.md and docs/mcp.md skimmed only
> - **Cited in:** I-033, I-034
> - **Agenda:** Q2
> - **Content policy:** notes only; Apache-2.0 allows quoting

## Summary
An open library that builds a **semantic ontology of a company's data** from database metadata: business terms mapped to tables and columns, valid join paths, metrics as reusable SQL, definitions, synonyms and lineage. People review and **certify** the draft; certified corrections and usage feed back in. Agents use it through **MCP, CLI and a REST API** to answer data questions with the SQL and steps shown. It leads two text-to-SQL benchmarks (BIRD-Interact, BEAVER) per its README.

## Detailed notes
- **Scope:** databases only. 11 engines: PostgreSQL, MySQL, Databricks, Snowflake, ClickHouse, Trino, BigQuery, Kyuubi, HeavyDB, DuckDB, SQLite. Not documents or code.
- **Lifecycle:** Discover (generate from metadata, connect existing semantic models) → Ground → Validate (test with real questions before experts certify) → Expose (MCP/CLI/API) → Learn (fold certified corrections and usage back). Portability via Apache Ossie.
- **Stack it runs:** web app, FastAPI ingestion and compilation service, FastMCP server (read-only tools, per-user sign-in), Postgres 17 + pgvector, optional Vault; Docker Compose and a Helm chart included. Python 3.12–3.13.
- **Models:** four roles (reasoning, non-reasoning, embed, rerank) defaulting to NVIDIA NIM, but each can point at **any OpenAI-compatible endpoint**.
- **MCP tools:** `check_readiness`, `search_terms`, `get_term`, `get_term_columns`, `get_term_sql_attributes`, `get_sql_attribute`, `describe_table`, `check_answerable`, `ask_question`.
- **Agent skills:** three skills in the Agent Skills format (`nvidia-ontology-setup`, `-management`, `-query`), each with `metadata.version`, evals, a benchmark file and a signature file (`skill.oms.sig`).
- **Security note from the README:** the ingestion service's endpoints (ingest, delete, reset, compile) have **no authentication of their own**; it must sit behind the network boundary.
- **Release cadence:** one release tag visible (v1.3.0); main changes daily.

## Key quotes
1. "An ontology holds that context: a shared, governed map from the concepts people ask about to the data behind them." (README)
2. "exposes it to any agent harness through MCP, CLI, and API." (README)
3. "With one well-modeled source and a fixed set of questions, direct SQL may be enough." (README)

## Verification of claims in our research
| Claim | What the repo says | Verdict |
|---|---|---|
| X post: "already crossed 15,000 stars" | Not checked (GitHub API blocked here) | ❌ not verified |
| X post: builds a semantic knowledge graph from DB metadata, exposed via MCP/CLI/API, Apache-2.0 | Matches README and license headers | ✅ |

## Relevance to our framework
- **Fit:** a **data-context** provider, not a general context-management system. Valuable when the factory builds features over client databases (analytics, reports, metrics), where agents must use the right business definitions.
- **Compatibility:** high. MCP door (ADR-0003), Agent Skills format (I-017), OpenAI-compatible models (ADR-0002), Docker Compose / Helm for client installs (Line B).
- **Pattern to borrow for our own context system:** draft → validate with real questions → human certifies → learn from corrections (I-034).
