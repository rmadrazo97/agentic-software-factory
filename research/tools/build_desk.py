#!/usr/bin/env python3
"""Build research/desk.html (the Research Desk) from the repo's research files."""
import glob, json, os, re, sys

REPO = sys.argv[1] if len(sys.argv) > 1 else "/home/user/agentic-software-factory"
R = os.path.join(REPO, "research")
GH = "https://github.com/rmadrazo97/agentic-software-factory/blob/claude/upbeat-clarke-9lexc9/"
TYPES = [("talks", "Talks & videos"), ("articles", "Articles & guides"), ("papers", "Papers"),
         ("social", "Social posts"), ("platforms", "Platforms & repos"), ("ai-syntheses", "AI syntheses (secondary)")]
YOURS = {"S-002", "S-013", "S-015", "S-034", "S-010", "S-033"}

def meta(txt, key):
    m = re.search(r"\*\*" + re.escape(key) + r":\*\*\s*([^\n·]*)", txt)
    return m.group(1).strip() if m else ""

# ---- sources
sources = []
for folder, label in TYPES:
    for f in sorted(glob.glob(os.path.join(R, "sources", folder, "**", "*.md"), recursive=True)):
        txt = open(f, encoding="utf-8").read()
        sid = meta(txt, "ID")
        if not sid.startswith("S-"):
            continue
        st = meta(txt, "Retrieval status")[:2].strip()
        st = {"✅": "full", "🟡": "partial", "🔴": "missing"}.get(st, "secondary" if folder == "ai-syntheses" else "full")
        agenda = meta(txt, "Agenda")
        sources.append(dict(id=sid, t=txt.split("\n", 1)[0].lstrip("# ").strip(), type=folder, st=st,
                            q=re.findall(r"Q\d+", agenda), mine=sid in YOURS,
                            url=GH + os.path.relpath(f, REPO)))
sources.sort(key=lambda s: int(s["id"][2:]))

# ---- findings
SUMMARY = {
    "F-001": "A factory that pays off is governed, verifies with deterministic checks first, traces every run and turns human judgment into checks. Organized in six planes.",
    "F-002": "Every cited source exists and the architecture holds, but many numbers and attributions in the AI-generated documents were wrong. Quote only primary sources.",
    "F-003": "Autonomous development, autonomous maintenance and human hours are lanes of one system: same tracker, skills and gates. Every item has an accountable human. Human review is the real limit, so approvals are tiered by risk.",
    "F-005": "Everyone in the client company builds through the factory at their level: Ship, Build or Propose. Engineers build the rails. Zero trust, shared knowledge and a weekly heartbeat make it safe.",
    "F-006": "Fixed checks decide how far each change can go: auto-merge, one-click approve or full review; a model can only add review. Rules and agents earn trust in shadow mode. Humans get a short brief, not a diff.",
    "F-007": "The framework ships a method, not test tools. Per project the factory saves its own verify skills, writes a validation contract before code, turns live checks into fixed tests, and attaches screenshots and video from real runs.",
    "F-008": "Triage each request on size and risk and route it to the smallest path (Direct, Brief, Spec, Program). Ask only what the repo can't answer. Write a short delta spec linked to tests. All as skills.",
    "F-009": "The factory is a .factory/ folder of YAML and Markdown: 4 kinds (Factory, Agent, Policy, Pack), one reuse mechanism, guardrails that only tighten and are read from the protected branch, git packs pinned in a lockfile.",
    "F-010": "Onboard any codebase with skills: detect the stack, score readiness (it gates the lanes), bootstrap context as drafts, verify, then one onboarding PR. Many apps live in one factory; a cross-app change is one work item.",
    "F-011": "One Postgres-backed image, Compose to Helm. A plain Postgres run table holds all state; sandboxes are disposable, isolated (microVM by default) and reach the network only through their proxy. Two adapters: docker, then k8s.",
    "F-012": "Agents raise requests, never act on them. One raise action, two caps, dedupe on the target, evidence re-run by fixed checks. A human accepts every item, and its fix never auto-merges.",
    "F-013": "The sandbox holds no credentials. The service starts each sandbox behind an Envoy proxy that injects short-lived test credentials bound to endpoints. Forge access stays in the service. Proven open source is added by client size.",
    "F-014": "Customer signals stay in the client's tools. Items no member created need an accepted brief; runs read only that brief; git carries only a stamped key; a deploy step completes items and a person tells the customer.",
    "F-015": "Assume breach. A run holds no credentials, reaches only its proxy, runs in a microVM and leaves nothing trusted except its PR. Eight invariants and a security-event list sent to Langfuse.",
    "F-016": "The service exports plain OpenTelemetry to Langfuse. One run is one trace; only allow-listed fields leave; every security event is mapped; the sandbox emits nothing.",
    "F-017": "A new product is an ordinary app that starts empty: pitch, client-owned accounts, a human scaffold commit, onboarding, a walking skeleton, a baseline checklist, then a human go-live gate. One skill, no packs in v1.",
    "F-018": "Context is Markdown in the client's git only. Anyone asks through any door and gets checked quotes. Context learns only through reviewed pull requests; no memory store.",
    "F-019": "Two core agents. Runners are scored as harness + model pairs by offline replay on the client's own work, graded by held-out tests. A person merges promotions; harnesses are pinned by digest.",
    "F-020": "A builder and a delivery owner per client. Hosts in the client's account, no standing access, two release rings, working-hours response; the factory stops safely and queues work.",
    "F-021": "A small compliance kit: one sheet, two Common Paper cover pages, one licence-check CI template, one broker letter. SOC 2 only when a buyer asks. Counsel reviews before first use.",
    "F-022": "An eight-number weekly heartbeat from data we already hold, against the client's own baseline. Handover is judged by client people doing real changes; the client holds everything from week one.",
    "F-023": "One code-health ratchet in the client's CI, compared with the merge base; limits on an always-human path; cleanup through existing raise and migrate.",
    "F-024": "Cost per accepted change from the proxy log plus review minutes. Hard per-run cap at the proxy, monthly cap with a reserve for urgent work, fixed model tiers and no router.",
    "F-025": "Lanes use a client-owned metered credential at the proxy; people bring their own seats through the doors. Lanes never run on Claude subscriptions.",
    "F-026": "Client-pinned criteria and a weekly baseline series; before/after against the team's own history; a fixed verdict rule (better, no better, cannot tell); saved time is capacity, never cash.",
    "F-027": "First proposal: sell the cross-vendor, client-owned operation vendors don't. Price by review slot; model spend on the client's account, no markup. Five pilot hypotheses to validate.",
    "F-028": "Shadowing: the person runs one skill on one named task; video, screenshots and documents are reduced and redacted on their machine; the output is a reviewed draft skill with an outcome check. No scoring of people.",
    "F-004": "Doors, not a harness. The factory is a headless service; people use their own agents (Claude Code, Codex, Cursor, Claude, ChatGPT) and reach it through a CLI, a remote MCP server and a chat gateway. Harnesses only run the autonomous lanes.",
}
findings = []
for f in sorted(glob.glob(os.path.join(R, "findings", "F-*.md"))):
    txt = open(f, encoding="utf-8").read()
    fid = os.path.basename(f)[:5]
    title = txt.split("\n", 1)[0].lstrip("# ").split(":", 1)[-1].strip()
    status = (meta(txt, "Status") or "draft").split()[0]
    summ = SUMMARY.get(fid)
    if not summ:
        m = re.search(r"## Conclusion\s*\n+(.+?)\n\n", txt, re.S)
        summ = m.group(1).strip().replace("\n", " ") if m else ""
        summ = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", summ).replace("**", "")
        if len(summ) > 260: summ = summ[:257].rsplit(" ", 1)[0] + "…"
    findings.append(dict(id=fid, t=title, st=status, s=summ, url=GH + os.path.relpath(f, REPO)))

# ---- ideas
ideas = []
for f in sorted(glob.glob(os.path.join(R, "ideas", "I-*.md"))):
    txt = open(f, encoding="utf-8").read()
    ideas.append(dict(id=os.path.basename(f)[:5], t=txt.split("\n", 1)[0].split(":", 1)[-1].strip(),
                      st=(meta(txt, "Status") or "candidate").split()[0], url=GH + os.path.relpath(f, REPO)))

# ---- open questions
status_md = open(os.path.join(R, "STATUS.md"), encoding="utf-8").read()
questions = []
for line in status_md.split("\n"):
    m = re.match(r"\|\s*(Q\d+)\s*\|\s*([^|]+)\|", line)
    if m:
        q = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", m.group(2)).strip()
        questions.append(dict(id=m.group(1), t=q))
for q in questions:
    q["t"] = re.sub(r"\s*\((?:Pricing follows|reframed)[^)]*\)", "", q["t"]).replace(" (reframed after the advisor review)", "").strip()
gaps = [q for q in questions if 11 <= int(q["id"][1:]) <= 21]
questions = [q for q in questions if not 11 <= int(q["id"][1:]) <= 21]

# ---- scope map
scope = []
for line in open(os.path.join(R, "SCOPE.md"), encoding="utf-8").read().split("\n"):
    c = [x.strip() for x in line.strip().strip("|").split("|")]
    if len(c) == 4 and c[2] in ("🟢", "🟡", "🔴"):
        scope.append(dict(area=c[0], item=c[1], st={"🟢": "g", "🟡": "y", "🔴": "r"}[c[2]], basis=c[3]))

nxt = re.search(r"\*\*Next up:\*\*\s*([^|\n]+)\|\s*([^\n]+)", open(os.path.join(R, "SCOPE.md"), encoding="utf-8").read())
next_up = dict(area=nxt.group(1).strip(), why=nxt.group(2).strip()) if nxt else None
# ---- link map for basis tokens
links = {s["id"]: s["url"] for s in sources}
for f in glob.glob(os.path.join(R, "findings", "F-*.md")) + glob.glob(os.path.join(R, "ideas", "I-*.md")):
    links[os.path.basename(f)[:5]] = GH + os.path.relpath(f, REPO)
for f in glob.glob(os.path.join(REPO, "docs", "adr", "*.md")):
    links["ADR-" + os.path.basename(f)[:4]] = GH + os.path.relpath(f, REPO)
links["Q"] = GH + "research/STATUS.md"

data = dict(scope=scope, next=next_up, links=links, sources=sources, findings=findings, ideas=ideas, questions=questions, gaps=gaps,
            types=TYPES, asof="2026-11-29")
tpl = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "desk-template.html"), encoding="utf-8").read()
out = tpl.replace("/*DATA*/", json.dumps(data, ensure_ascii=False).replace("<", "\\u003c"))
open(os.path.join(R, "desk.html"), "w", encoding="utf-8").write(out)
print(f"desk.html: {len(scope)} scope items, {len(sources)} sources, {len(findings)} findings, {len(ideas)} ideas, {len(questions)} questions, {len(gaps)} gaps")
