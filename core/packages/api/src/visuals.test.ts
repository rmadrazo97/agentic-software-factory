// AU-19: the visual checks. Every construct the plan names is refused (one case each), the size
// caps hold, a plain diagram and a static mock pass, the output schema only grows by `visuals`,
// and the status block for a tracker comment is fixed text.
import { describe, expect, it } from 'vitest';
import { STEP_OUTPUT_SCHEMAS, stepOutputJsonSchema } from './steps.js';
import {
  mermaidBlockFor,
  splitVisuals,
  VISUAL_HTML_CSP,
  VISUAL_LIMITS,
  VISUAL_RAW_HEADERS,
  type Visual,
  VisualsSchema,
  visualMermaidBlock,
  visualOutputJsonSchema,
  visualProblem,
} from './visuals.js';

const html = (body: string): Visual => ({ kind: 'html', name: 'mock', body });
const mermaid = (body: string): Visual => ({ kind: 'mermaid', name: 'flow', body });

const PAGE = `<!doctype html>
<html lang="en"><head><title>Pay now</title>
<style>
  :root { --bg: #fff; --fg: #111; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0d1117; --fg: #e6edf3; } }
  body { background: var(--bg); color: var(--fg); font-family: system-ui, sans-serif; }
  .logo { background-image: url("data:image/png;base64,iVBORw0KGgo="); }
</style></head>
<body><p>Mock: not the real product</p><a href="#paid">Paid</a>
<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="">
<svg width="10" height="10"><rect width="10" height="10"/></svg>
<section id="paid"><button>Pay now</button></section></body></html>`;

const FLOW = `flowchart LR
  A["Opens the invoice"] --> B{"Paid already?"}
  B -- yes --> C["Shows the receipt"]
  B -- no --> D["Shows Pay now"]:::new
  classDef new stroke-width:3px`;

describe('visualProblem: HTML', () => {
  it('keeps a static, self-contained page with inline CSS, data: images and light/dark', () => {
    expect(visualProblem(html(PAGE))).toBeNull();
  });

  it.each([
    ['<script', '<script>alert(1)</script>', 'html-script'],
    ['<SCRIPT with spaces', '< SCRIPT src=x></script>', 'html-script'],
    ['an onclick handler', '<button onclick="x()">Pay</button>', 'html-handler'],
    ['an onload handler', '<body onload=x()>', 'html-handler'],
    ['a handler after a slash', '<svg/onload=x>', 'html-handler'],
    ['a javascript: href', '<a href="javascript:x()">Pay</a>', 'html-script-url'],
    ['an entity-spelled javascript: href', '<a href="jav&#x61;script&colon;x()">Pay</a>', 'html-script-url'],
    ['a javascript: href split by a tab', '<a href="java\tscript:x()">Pay</a>', 'html-script-url'],
    ['an external https src', '<img src="https://evil.example/x.png">', 'html-external-url'],
    ['an external http href', "<a href='http://evil.example'>x</a>", 'html-external-url'],
    ['a protocol-relative src', '<img src=//evil.example/x.png>', 'html-external-url'],
    ['an external srcset', '<img srcset="https://evil.example/x.png 2x">', 'html-external-url'],
    ['an svg xlink:href', '<svg><use xlink:href="https://evil.example/s.svg#a"/></svg>', 'html-external-url'],
    ['a data:text/html href', '<a href="data:text/html,hi">x</a>', 'html-external-url'],
    ['<iframe', '<iframe srcdoc="x"></iframe>', 'html-iframe'],
    ['<frame', '<frame src="a">', 'html-iframe'],
    ['<object', '<object data="x.swf"></object>', 'html-object'],
    ['<embed', '<embed src="x">', 'html-embed'],
    ['<link', '<link rel="stylesheet" href="s.css">', 'html-link'],
    ['<meta refresh', '<meta http-equiv="refresh" content="0;url=/x">', 'html-meta'],
    ['<base', '<base href="/">', 'html-base'],
    ['<form', '<form><input></form>', 'html-form'],
    ['@import', '<style>@import "x.css";</style>', 'html-import'],
    ['url( to a server', '<style>body { background: url(https://evil.example/x.png) }</style>', 'html-css-url'],
    ['url( to a relative path', '<div style="background:url(/x.png)"></div>', 'html-css-url'],
    ['url( split by whitespace', '<style>a { background: url ( "//evil.example/x" ) }</style>', 'html-css-url'],
    ['a CSS expression', '<div style="width: expression(alert(1))"></div>', 'html-css-expression'],
  ])('refuses %s', (_name, body, rule) => {
    expect(visualProblem(html(body))).toBe(rule);
  });

  it('refuses a page over 60 KB, and keeps one at the cap', () => {
    const pad = (n: number) => `<p>${'x'.repeat(n - 7)}</p>`;
    expect(visualProblem(html(pad(VISUAL_LIMITS.htmlBytes)))).toBeNull();
    expect(visualProblem(html(pad(VISUAL_LIMITS.htmlBytes + 1)))).toBe('too-large');
    // Bytes, not characters: 30k two-byte characters is 60 000 bytes plus the tags.
    expect(visualProblem(html(`<p>${'é'.repeat(30_721)}</p>`))).toBe('too-large');
  });

  it('refuses bidi, invisible and control characters', () => {
    expect(visualProblem(html('<p>pay‮yap</p>'))).toBe('unsafe-char');
    expect(visualProblem(html('<p>pay​now</p>'))).toBe('unsafe-char');
    expect(visualProblem(html('<p>pay\rnow</p>'))).toBe('unsafe-char');
  });
});

describe('visualProblem: Mermaid', () => {
  it('keeps a plain flowchart, a sequence diagram and a journey', () => {
    expect(visualProblem(mermaid(FLOW))).toBeNull();
    expect(visualProblem(mermaid('sequenceDiagram\n  Person->>App: Pay\n  App-->>Person: Receipt'))).toBeNull();
    expect(visualProblem(mermaid('%% the path\njourney\n  title Pay\n  section Asked\n    Filed: 5: Team'))).toBeNull();
    expect(visualProblem(mermaid('classDiagram\n  Animal <|-- Duck'))).toBeNull();
  });

  it.each([
    ['no diagram type', 'A --> B', 'mermaid-type'],
    ['an unknown diagram type', 'pie\n  "a": 1', 'mermaid-type'],
    ['an init directive', '%%{init: {"securityLevel": "loose"}}%%\nflowchart LR\n  A --> B', 'mermaid-directive'],
    ['frontmatter', '---\nconfig:\n  securityLevel: loose\n---\nflowchart LR\n  A --> B', 'mermaid-directive'],
    ['an HTML label', 'flowchart LR\n  A["<b>Pay</b>"] --> B', 'mermaid-html'],
    ['a <br> label', 'flowchart LR\n  A["Pay<br>now"] --> B', 'mermaid-html'],
    ['an HTML entity', 'flowchart LR\n  A["Pay &amp; go"] --> B', 'mermaid-html'],
    ['a click callback', 'flowchart LR\n  A --> B\n  click A callback "Tip"', 'mermaid-click'],
    ['a click href', 'flowchart LR\n  A --> B\n  click A "page.html"', 'mermaid-click'],
    ['a call', 'flowchart LR\n  A --> B\n  click A call run()', 'mermaid-click'],
    ['a sequence link', 'sequenceDiagram\n  A->>B: hi\n  link A: Docs @ /docs', 'mermaid-link'],
    ['a URL', 'flowchart LR\n  A["see https://evil.example"] --> B', 'mermaid-link'],
    ['javascript:', 'flowchart LR\n  A["javascript:x"] --> B', 'mermaid-link'],
    ['a style url(', 'flowchart LR\n  A --> B\n  style A fill:url(x)', 'mermaid-link'],
    ['a fence', 'flowchart LR\n  A --> B\n```\n# heading', 'mermaid-fence'],
  ])('refuses %s', (_name, body, rule) => {
    expect(visualProblem(mermaid(body))).toBe(rule);
  });

  it('refuses a diagram over 16 KB or 200 lines', () => {
    expect(visualProblem(mermaid(`flowchart LR\n  A["${'x'.repeat(VISUAL_LIMITS.mermaidBytes)}"]`))).toBe('too-large');
    const long = ['flowchart LR', ...Array.from({ length: 200 }, (_, i) => `  n${i} --> n${i + 1}`)].join('\n');
    expect(visualProblem(mermaid(long))).toBe('mermaid-too-long');
  });
});

describe('the visuals list', () => {
  it('holds at most three, of the two kinds, with plain names', () => {
    const v = { kind: 'mermaid', name: 'flow', body: FLOW };
    expect(VisualsSchema.safeParse([v, v, v]).success).toBe(true);
    expect(VisualsSchema.safeParse([v, v, v, v]).success).toBe(false);
    expect(VisualsSchema.safeParse([{ ...v, kind: 'svg' }]).success).toBe(false);
    expect(VisualsSchema.safeParse([{ ...v, name: '../x' }]).success).toBe(false);
    expect(VisualsSchema.safeParse([{ ...v, extra: 1 }]).success).toBe(false);
    expect(VisualsSchema.safeParse([{ ...v, body: 'x'.repeat(VISUAL_LIMITS.htmlBytes + 1) }]).success).toBe(false);
  });

  it('splitVisuals takes the field off only when offered', () => {
    const out = { route: 'build', title: 't', visuals: [{ kind: 'mermaid', name: 'flow', body: FLOW }] };
    expect(splitVisuals(out, false)).toEqual({ rest: out, visuals: null });
    expect(splitVisuals(out, true)).toEqual({ rest: { route: 'build', title: 't' }, visuals: out.visuals });
    expect(splitVisuals({ route: 'build' }, true)).toEqual({ rest: { route: 'build' }, visuals: null });
    // Not offered: the strict brief schema still refuses the extra field, as today.
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse(splitVisuals(out, false).rest).success).toBe(false);
  });

  it('the offered output schema is the usual one plus an optional `visuals`', () => {
    for (const kind of ['triage', 'spec'] as const) {
      const usual = stepOutputJsonSchema(kind);
      const offered = visualOutputJsonSchema(kind);
      const { visuals, ...rest } = offered.properties as Record<string, unknown>;
      expect(rest).toEqual(usual.properties);
      expect(offered.required).toEqual(usual.required);
      expect(visuals).toMatchObject({ type: 'array', maxItems: VISUAL_LIMITS.perStep });
      // The usual schema is untouched (X-1).
      expect(Object.hasOwn(stepOutputJsonSchema(kind).properties as object, 'visuals')).toBe(false);
    }
  });
});

describe('serving headers', () => {
  it('the raw body goes with a CSP for a sandboxed frame, and nosniff', () => {
    expect(VISUAL_HTML_CSP.startsWith("default-src 'none'; style-src 'unsafe-inline'; img-src data:")).toBe(true);
    expect(VISUAL_HTML_CSP).toContain('sandbox');
    expect(VISUAL_RAW_HEADERS['content-security-policy']).toBe(VISUAL_HTML_CSP);
    expect(VISUAL_RAW_HEADERS['x-content-type-options']).toBe('nosniff');
  });
});

describe('mermaidBlockFor (for AU-2 status comments)', () => {
  it('is a fenced flowchart of fixed words, the current status highlighted', () => {
    const block = mermaidBlockFor({ state: 'in_review' });
    expect(block.startsWith('```mermaid\nflowchart LR\n')).toBe(true);
    expect(block.endsWith('\n```')).toBe(true);
    expect(block).toContain('s4["In review"]:::now');
    expect(block).not.toContain('s5["Shipped"]:::now');
    expect(visualProblem(mermaid(block.slice('```mermaid\n'.length, -'\n```'.length)))).toBeNull();
  });

  it('ends a failed or cancelled item in a highlighted stop with the reason code', () => {
    expect(mermaidBlockFor({ state: 'failed', reason: 'checks' })).toContain('stop["Failed: checks"]:::now');
    expect(mermaidBlockFor({ state: 'cancelled', reason: null })).toContain('stop["Cancelled"]:::now');
  });

  it('embeds a stored Mermaid visual, never an HTML mock or a refused body', () => {
    expect(visualMermaidBlock(mermaid(FLOW))).toBe(`\`\`\`mermaid\n${FLOW}\n\`\`\``);
    expect(visualMermaidBlock(html(PAGE))).toBeNull();
    expect(visualMermaidBlock(mermaid('flowchart LR\n  A["<b>x</b>"]'))).toBeNull();
  });
});
