#!/usr/bin/env python3
"""Build research/desk.html (the Research Desk) from the repo's research files."""
import base64, glob, gzip, json, os, re, sys

REPO = sys.argv[1] if len(sys.argv) > 1 else "/home/user/agentic-software-factory"
R = os.path.join(REPO, "research")
RP = lambda f: os.path.relpath(f, REPO)  # repo-relative path; every file opens in the page's own reader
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
                            p=RP(f)))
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
    findings.append(dict(id=fid, t=title, st=status, s=summ, p=RP(f)))

# ---- ideas
ideas = []
for f in sorted(glob.glob(os.path.join(R, "ideas", "I-*.md"))):
    txt = open(f, encoding="utf-8").read()
    ideas.append(dict(id=os.path.basename(f)[:5], t=txt.split("\n", 1)[0].split(":", 1)[-1].strip(),
                      st=(meta(txt, "Status") or "candidate").split()[0], p=RP(f)))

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
links = {s["id"]: s["p"] for s in sources}
for f in glob.glob(os.path.join(R, "findings", "F-*.md")) + glob.glob(os.path.join(R, "ideas", "I-*.md")):
    links[os.path.basename(f)[:5]] = RP(f)
for f in glob.glob(os.path.join(REPO, "docs", "adr", "*.md")):
    links["ADR-" + os.path.basename(f)[:4]] = RP(f)
links["Q"] = "research/STATUS.md"

# ---- architecture (docs/architecture/model.md, README.md, diagrams/)
A = os.path.join(REPO, "docs", "architecture")
DOCS = os.path.join(REPO, "docs")
def cells(line):
    return [x.strip() for x in line.strip().strip("|").split("|")]
def section(md, title_re):
    m = re.search(r"^## " + title_re + r".*?$(.*?)(?=^## |\Z)", md, re.S | re.M)
    return m.group(1) if m else ""
def inline(t):
    """Markdown inline -> short HTML: links to GitHub, code spans, bold."""
    import html
    t = html.escape(t, quote=False)
    t = re.sub(r"`([^`]+)`", r"<code>\1</code>", t)
    t = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"\*([^*]+)\*", r"<i>\1</i>", t)
    return t
def doc_ref(name):
    """`runtime` -> docs/runtime/README.md ; `adr/0003` -> docs/adr/0003-*.md"""
    if name.startswith("adr/"):
        hits = glob.glob(os.path.join(DOCS, "adr", name[4:] + "-*.md"))
        path, label = (hits[0] if hits else None), "ADR-" + name[4:]
    else:
        path, label = os.path.join(DOCS, name, "README.md"), name
    if not path or not os.path.exists(path):
        return dict(n=label, p="")
    first = open(path, encoding="utf-8").readline().lstrip("# ").strip()
    return dict(n=label, p=os.path.relpath(path, REPO), t=first)

def owner_questions(name):
    """Open owner questions from a design README's 'Owner questions' / 'Open questions' section."""
    if name.startswith("adr/"):
        return []
    path = os.path.join(DOCS, name, "README.md")
    if not os.path.exists(path):
        return []
    md = open(path, encoding="utf-8").read()
    body = section(md, r"(?:\d+\.\s*)?(?:Owner questions?|Open questions)")
    qs = []
    for line in body.split("\n"):
        line = line.strip()
        m = re.match(r"\d+\.\s+(.*)", line) or re.match(r"Business only:\s*(\S.*)", line)
        if m:
            q = re.sub(r"\s*\[S-[^\]]*\]", "", m.group(1))
            q = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", q)
            qs.append(dict(src=name, q=inline(q)))
    return qs

model = open(os.path.join(A, "model.md"), encoding="utf-8").read()
ALIAS = {"setup by size": "Setup by company size", "attribution": "Agent identity and credentials",
         "agent credentials": "Agent identity and credentials", "zero trust": "Zero-trust access",
         "stacks as code": "Stack-agnostic", "approvals by risk": "Approvals tiered by risk",
         "benchmarks and routing": "Benchmarks and model routing", "intake": "Feature requests into the factory"}
def match_scope(kw):
    """Map a short scope keyword from model.md to SCOPE.md rows (indexes)."""
    k = ALIAS.get(kw.lower(), kw).lower()
    starts = [i for i, s in enumerate(scope) if s["item"].lower().startswith(k)]
    if starts: return starts[:1]
    words = [i for i, s in enumerate(scope) if re.search(r"\b" + re.escape(k) + r"\b", s["item"].lower())]
    if words: return words[:1]
    return [i for i, s in enumerate(scope) if s["area"].lower().startswith(k)]

status_rows = {}
for line in section(model, r"7\. Status").split("\n"):
    c = cells(line)
    if len(c) == 3 and c[0].startswith("C"):
        ids = re.findall(r"\d+", c[0])
        rng = range(int(ids[0]), int(ids[-1]) + 1)
        for n in rng:
            status_rows["C%d" % n] = dict(st=c[1], note=inline(c[2]))
RANK = {"g": 0, "y": 1, "r": 2}
components = []
for line in section(model, r"1\. Components").split("\n"):
    c = cells(line)
    if len(c) != 7 or not re.match(r"C\d+$", c[0]):
        continue
    design = re.findall(r"`([^`]+)`", c[4])
    idx = []
    for kw in [k.strip() for k in c[6].split(",") if k.strip()]:
        for i in match_scope(kw):
            if i not in idx: idx.append(i)
    if not any(True for _ in idx):
        print("warning: no scope items for", c[0], file=sys.stderr)
    stat = status_rows.get(c[0], dict(st="green", note=""))
    light = max([scope[i]["st"] for i in idx] + [{"green": "g", "yellow": "y", "red": "r"}.get(stat["st"].split(",")[0], "g")], key=RANK.get)
    qs, seen = [], set()
    for d in design:
        for q in owner_questions(d):
            if q["q"] not in seen:
                seen.add(q["q"]); qs.append(q)
    components.append(dict(id=c[0], name=c[1], role=inline(c[2]), kind=c[3], design=[doc_ref(d) for d in design],
                           f=re.findall(r"F-\d{3}", c[5]), scope=idx, light=light, status=stat["st"], note=stat["note"], q=qs))
mapped = {i for comp in components for i in comp["scope"]}

# diagrams: caption + steps from README, <svg> from each diagrams/NN-*.html
readme = open(os.path.join(A, "README.md"), encoding="utf-8").read()
def mdlinks(t, base):
    """[label](rel/path.md) -> an in-page button that opens the file in the reader."""
    def rep(m):
        target = os.path.normpath(os.path.join(base, m.group(2).split("#")[0]))
        if os.path.isdir(target) and os.path.exists(os.path.join(target, "README.md")):
            target = os.path.join(target, "README.md")
        if target.endswith(".md") and os.path.exists(target):
            return '<button type="button" class="sref" data-file="' + RP(target) + '">' + m.group(1) + "</button>"
        return '<span class="sref">' + m.group(1) + "</span>"
    return re.sub(r"\[([^\]]+)\]\(([^)]+)\)", rep, t)
def svg_of(path):
    s = open(path, encoding="utf-8").read()
    s = re.search(r"<svg.*?</svg>", s, re.S).group(0)
    style = re.search(r"<style>(.*?)</style>", s, re.S)
    s = re.sub(r"<style>.*?</style>\s*", "", s, flags=re.S)
    s = re.sub(r'\s(width|height)="\d+"', "", s, count=2)
    css = style.group(1) if style else ""
    css = re.sub(r"@import url\('[^']*'\);", "", css).replace("<![CDATA[", "").replace("]]>", "")
    return s, css.strip()
diagrams, svg_css = [], ""
for m in re.finditer(r"^## (\d\d) (.+?)\n(.*?)(?=^## |\Z)", readme, re.S | re.M):
    num, title, body = m.group(1), m.group(2).strip(), m.group(3)
    files = glob.glob(os.path.join(A, "diagrams", num + "-*.html"))
    if not files:
        continue
    lines = [l.strip() for l in body.split("\n") if l.strip() and not l.strip().startswith("![")]
    cap = [l for l in lines if not re.match(r"(\d+\.|- )", l)][:2]
    cap = [re.sub(r"\s*\[HTML\]\([^)]+\)", "", l) for l in cap]
    steps = []
    for l in lines:
        sm = re.match(r"(?:- )?([a-z]?\d+)\.\s+(.*)", l)
        if sm:
            steps.append(dict(k=sm.group(1), h=mdlinks(inline(sm.group(2)), A)))
    svg, css = svg_of(files[0])
    svg_css = svg_css or css
    diagrams.append(dict(n=num, t=title, cap=[inline(c) for c in cap], steps=steps,
                         html=os.path.relpath(files[0], REPO), svg=svg))
hero, hero_css = svg_of(os.path.join(A, "diagrams", "01-overview.svg"))
svg_css = svg_css or hero_css

# ---- every Markdown file in the repo, embedded once as gzip+base64 JSON {path: text}
md_files, md_text = [], {}
for root, dirs, names in os.walk(REPO):
    dirs[:] = sorted(d for d in dirs if d not in (".git", "node_modules", ".claude", "dist", "coverage"))
    for n in sorted(names):
        if not n.endswith(".md"):
            continue
        f = os.path.join(root, n)
        txt = open(f, encoding="utf-8").read()
        p = RP(f)
        first = next((l for l in txt.split("\n") if l.startswith("# ")), "")
        title = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", first[2:]).replace("`", "").strip() or n[:-3]
        tag = meta(txt, "ID") if "/sources/" in p else ""
        if not tag.startswith("S-"): tag = ""
        bm = re.match(r"(F-\d{3}|I-\d{3})", n)
        if bm and ("/findings/" in p or "/ideas/" in p): tag = bm.group(1)
        if p.startswith("docs/adr/") and re.match(r"\d{4}-", n): tag = "ADR-" + n[:4]
        title = re.sub(r"^(?:F|I)-\d{3}:\s*", "", title)
        md_files.append([p, title, tag])
        md_text[p] = txt
mdz = base64.b64encode(gzip.compress(json.dumps(md_text, ensure_ascii=False).encode("utf-8"), 9)).decode("ascii")

# ---- roadmap: the rung ladder (docs/08-roadmap.md) + build progress (docs/poc/progress.json), read at build time
ROAD = os.path.join(DOCS, "08-roadmap.md")
road_md = open(ROAD, encoding="utf-8").read()
prog_path = os.path.join(DOCS, "poc", "progress.json")
prog = json.load(open(prog_path, encoding="utf-8")) if os.path.exists(prog_path) else {}
heads = {}  # rung id -> its "## v0.x ..." heading text, for the reader's anchor
for m in re.finditer(r"^## (v\d+\.[\dx]+\b.*?)\s*$", road_md, re.M):
    heads[m.group(1).split()[0]] = m.group(1)
ladder = []
for line in section(road_md, r"The ladder").split("\n"):
    c = cells(line)
    if len(c) == 3 and re.match(r"v\d+\.[\dx]+\b", c[0]):
        rid, _, name = c[0].partition(" ")
        ladder.append(dict(id=rid, name=name.strip(), can=inline(c[1]), route=inline(c[2])))
ids = [r["id"] for r in ladder]
for r in prog.get("rungs", []):  # a rung in progress.json but not in the table still shows
    if r.get("id") not in ids:
        ladder.append(dict(id=r["id"], name=r.get("name", ""), can="", route="")); ids.append(r["id"])
pst = {r.get("id"): r.get("status", "planned") for r in prog.get("rungs", [])}
for r in ladder:
    r["st"] = pst.get(r["id"], "planned")
    r["head"] = heads.get(r["id"], "")
    if r["route"] in ("The same", "The same."):  # repeat the route the rung inherits
        prev = next((x["route"] for x in reversed(ladder[:ladder.index(r)]) if x["route"] not in ("The same", "The same.")), "")
        r["route"], r["same"] = prev, True
roadmap = dict(p=RP(ROAD), plan="docs/poc/plan.md", rungs=ladder, current=prog.get("current_rung", ""),
               updated=prog.get("updated", ""), now=prog.get("now", []), next=prog.get("next", []),
               done=prog.get("done_log", []), ahead=prog.get("ahead", []), owner=prog.get("owner_items", []),
               ring0=prog.get("ring0_release", ""),
               wps=[dict(id=str(w.get("id", "")), name=w.get("name", ""), wave=str(w.get("wave", "")),
                         st={"building": "in-progress"}.get(w.get("status", "todo"), w.get("status", "todo")), tests=w.get("tests"), rung=w.get("rung")) for w in prog.get("work_packages", [])])
if not ladder:
    print("warning: no rungs parsed from docs/08-roadmap.md", file=sys.stderr)

data = dict(roadmap=roadmap, scope=scope, next=next_up, links=links, sources=sources, findings=findings, ideas=ideas, questions=questions, gaps=gaps,
            types=TYPES, asof="2026-11-30", components=components, files=md_files,
            diagrams=[{k: v for k, v in d.items() if k != "svg"} for d in diagrams])
templates = '<template id="svg-hero">' + hero + "</template>\n" + "\n".join(
    '<template id="svg-%s">%s</template>' % (d["n"], d["svg"]) for d in diagrams)
tpl = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "desk-template.html"), encoding="utf-8").read()
out = (tpl.replace("/*DATA*/", json.dumps(data, ensure_ascii=False).replace("<", "\\u003c"))
          .replace("/*SVGCSS*/", svg_css).replace("<!--SVGS-->", templates)
          .replace("<!--MDZ-->", '<script type="application/octet-stream" id="mdz">' + mdz + "</script>"))
open(os.path.join(R, "desk.html"), "w", encoding="utf-8").write(out)
print(f"desk.html: {len(components)} components, {len(diagrams)} diagrams, {len(scope)} scope items "
      f"({len(scope) - len(mapped)} not tied to a component), {len(sources)} sources, {len(findings)} findings, "
      f"{len(ideas)} ideas, {len(questions)} questions, {len(gaps)} gaps, {len(ladder)} rungs, "
      f"{len(roadmap['wps'])} work packages, {len(md_files)} files embedded, "
      f"{len(out.encode('utf-8'))//1024} KB")
