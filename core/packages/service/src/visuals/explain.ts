// AU-20 (plan-autonomy §3, "Interactive feature explainer"): the `visual:explain` skill, end to end
// on the service side.
//
// Offer: while the `visual` pack is pinned and the item's app lists `visual:explain` in
// `apps.<app>.skills`, a `triage` or `spec` step (the planned design) and a run's own `verify` step
// (the built design; never the review agent's step, never a session review) get the skill's text
// after their kit and an optional `explain` output field (`explainKitFor`).
//
// Record: the raw value is checked (`explainProblem`: strict shape and caps, plain text, ids,
// flow among siblings; at `verify`, refs only to the pull request's changed files), masked and
// checked again. At `verify` the code is read here from the forge's mirror at the pull request's
// head, never taken from the agent: each referenced range with three lines of context, masked,
// unsafe characters made visible, at most `EXPLAIN_LIMITS.codeBytes` in all. The record is stored
// as the item's `explain` visual (AU-19's store), replacing an earlier one. Recording never fails
// the step: the explainer is an extra.
//
// Serve: `GET /v1/items/<key>/explain.json` (the view) and `GET /v1/items/<key>/explain` (one
// trusted page, `static/explain.html`, with the view embedded as JSON data, served with a CSP that
// allows only that page's own script and style, by hash).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ApiError,
  type EffectiveConfig,
  EXPLAIN_LIMITS,
  EXPLAIN_VERSION,
  EXPLAIN_VISUAL_NAME,
  type ExplainCode,
  type ExplainDoc,
  type ExplainProblem,
  type ExplainRef,
  type ExplainStepKind,
  type ExplainView,
  embedJson,
  explainDocProblem,
  explainProblem,
  explainRefs,
  isUnsafeForTerminal,
  type Repo,
  StoredExplainSchema,
  TEXT_TTL_DAYS,
  terminalClean,
  type WorkItem,
  withExplainOutput,
} from '@asf/api';
import type { PackSource, ServiceContext } from '../context.js';
import type { ActingPerson } from '../launch-context.js';
import { VISUAL_ALIAS, VISUAL_PACK_RULE, visualPackOf, visualSkillsFor } from '../packs/visual.js';
import { atLeast, requiredLevel } from '../people/levels.js';
import { readPathsAt } from '../skills/read.js';
import { storedItemVisuals } from './index.js';

const DAY_MS = 24 * 3_600_000;
/** Lines of context shown above and below a referenced range. */
export const EXPLAIN_CONTEXT_LINES = 3;
/**
 * AU-20 review L5: a referenced file larger than this is never read (its size is asked first,
 * `git cat-file -s`); its ranges go without code.
 */
export const EXPLAIN_FILE_MAX_BYTES = 1024 * 1024;
/**
 * AU-20 review M2: a file with a PEM header anywhere (`-----BEGIN `) shows no code at all: a range
 * inside the block, after its header, would otherwise show the key's base64 lines unmasked.
 */
const PEM_HEADER_RE = /-----BEGIN /;
const SKILL = 'explain' as const;

// ---- offer ----

/** True when `app` has `visual:explain` attached (the pack pinned and the app listing it). */
export function explainAttached(config: Pick<EffectiveConfig, 'apps' | 'addOnPacks'>, app: string | null): boolean {
  return app !== null && visualSkillsFor(config, app).includes(SKILL);
}

/** The fixed line that tells the step where the explainer goes. */
export const EXPLAIN_WHERE =
  'An explainer is optional. Return it in the `explain` field of your output, as the explain skill says; one that breaks its rules is dropped.';
const EXPLAIN_WHERE_VERIFY =
  'Here the change is built: give refs, each to one of the pull request’s changed files at its head, with line numbers you read in that file.';

/**
 * For one `triage`, `spec` or run `verify` step of `app`: the kit text with the explain skill after
 * it and `outputSchema` with an optional `explain`, or null (not pinned or not attached: the step
 * runs as before). AU-20 review L4: a pinned pack that does not load, or lacks the skill, means no
 * offer (logged `explain.unoffered`), never a refused start: the explainer is an extra and must not
 * fail a step (a `verify` above all). AU-19's own visuals still refuse (`visualKitFor`).
 */
export async function explainKitFor(
  ctx: { packSource?: Pick<PackSource, 'loadVisual'>; log?: Pick<ServiceContext['log'], 'warn'> },
  config: EffectiveConfig,
  app: string | null,
  kind: ExplainStepKind,
  kitText: string,
  outputSchema: Record<string, unknown>,
): Promise<{ kitText: string; outputSchema: Record<string, unknown> } | null> {
  if (!config.addOnPacks?.visual || !explainAttached(config, app)) return null;
  const loaded = await visualPackOf(ctx, config);
  const skill =
    loaded && !('rules' in loaded) && Object.hasOwn(loaded.pack.skills, SKILL) ? loaded.pack.skills[SKILL] : undefined;
  if (!skill || skill.name !== `${VISUAL_ALIAS}:${SKILL}`) {
    ctx.log?.warn('explain.unoffered', { step: kind, rule: VISUAL_PACK_RULE });
    return null;
  }
  const block = (t: string) => t.replace(/\n+$/u, '');
  const parts = [kitText, skill.body, EXPLAIN_WHERE, ...(kind === 'verify' ? [EXPLAIN_WHERE_VERIFY] : [])];
  return { kitText: `${parts.map(block).join('\n\n')}\n`, outputSchema: withExplainOutput(outputSchema) };
}

// ---- record ----

/** The doc kept from a raw value (masked), or the problem that dropped it. */
export function checkExplain(
  raw: unknown,
  prFiles: readonly string[] | null,
  mask: (s: string) => string,
): { doc: ExplainDoc } | { problem: ExplainProblem } {
  const before = explainProblem(raw, { prFiles });
  if (before) return { problem: before };
  // Shape checked: mask every string, then check the text rules again (a mask could add any).
  const masked = maskStrings(raw as ExplainDoc, mask);
  const after = explainProblem(masked, { prFiles });
  if (after) return { problem: after };
  return { doc: masked };
}

function maskStrings<T>(v: T, mask: (s: string) => string): T {
  if (typeof v === 'string') return mask(v) as T;
  if (Array.isArray(v)) return v.map((x) => maskStrings(x, mask)) as T;
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = maskStrings(x, mask);
    return out as T;
  }
  return v;
}

/**
 * The code excerpts of `refs`, read with `read` (the file at the head; null when absent), masked
 * and made safe to show: each range plus `EXPLAIN_CONTEXT_LINES` lines around it, `end` as the
 * ref gave it (the text stops at the file's last line), unsafe characters shown as `\u{…}`. Once
 * `EXPLAIN_LIMITS.codeBytes` is reached, later ranges go without text. Pure apart from `read`.
 * AU-20 review M2, L5: a file over `EXPLAIN_FILE_MAX_BYTES`, with a PEM header anywhere, or whose
 * whole-file mask changes its line count shows no code (fail closed).
 */
export async function explainCode(
  refs: readonly ExplainRef[],
  read: (file: string) => Promise<Buffer | null>,
  mask: (s: string) => string,
): Promise<ExplainCode[]> {
  const files = new Map<string, { raw: string[]; masked: string[] } | null>();
  const out: ExplainCode[] = [];
  let bytes = 0;
  for (const r of refs.slice(0, EXPLAIN_LIMITS.refs)) {
    if (!files.has(r.file)) files.set(r.file, fileLines(await read(r.file), mask));
    const lines = files.get(r.file) ?? null;
    const base = { file: r.file, start: r.start, end: r.end };
    if (lines === null || r.start > lines.raw.length) {
      out.push({ ...base, firstLine: r.start, text: null });
      continue;
    }
    const firstLine = Math.max(1, r.start - EXPLAIN_CONTEXT_LINES);
    const last = Math.min(lines.raw.length, r.end + EXPLAIN_CONTEXT_LINES);
    const text = showCode(lines.raw.slice(firstLine - 1, last), lines.masked.slice(firstLine - 1, last), mask);
    const size = text === null ? 0 : Buffer.byteLength(text, 'utf8');
    if (text === null || bytes + size > EXPLAIN_LIMITS.codeBytes) {
      out.push({ ...base, firstLine, text: null });
      continue;
    }
    bytes += size;
    out.push({ ...base, firstLine, text });
  }
  return out;
}

/** A line's hidden characters (controls, bidi, invisible, line separators), as `\u{…}` text. */
export function hiddenCharsOf(line: string): string[] {
  const out = new Set<string>();
  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp !== 0x09 && (cp === 0x2028 || cp === 0x2029 || isUnsafeForTerminal(cp))) out.add(`\\u{${cp.toString(16)}}`);
  }
  return [...out];
}

/**
 * AU-20 review M2, L5: a file's lines, raw and masked as a whole file (so a secret that starts above
 * an excerpt is caught), or null when the file shows no code: absent, over
 * `EXPLAIN_FILE_MAX_BYTES`, holding a PEM header anywhere, or its mask changed the line count.
 */
function fileLines(buf: Buffer | null, mask: (s: string) => string): { raw: string[]; masked: string[] } | null {
  if (buf === null || buf.length > EXPLAIN_FILE_MAX_BYTES) return null;
  const text = buf.toString('utf8').replace(/\r\n?/g, '\n');
  if (PEM_HEADER_RE.test(text)) return null;
  const raw = text.split('\n');
  const masked = mask(text).split('\n');
  return masked.length === raw.length ? { raw, masked } : null;
}

/**
 * The excerpt as shown: masked as a whole (a secret over several lines is caught; `masked` is the
 * window of the whole file's mask, masked again), and each line that held a hidden character (which
 * the mask folds away) marked with them, so a reviewer sees a bidi or invisible trick instead of
 * losing it. Null when masking changed the line count (the line numbers would lie): the range is
 * then shown without code (fail closed).
 */
function showCode(lines: readonly string[], window: readonly string[], mask: (s: string) => string): string | null {
  const masked = mask(window.join('\n')).split('\n');
  if (masked.length !== lines.length) return null;
  return masked
    .map((m, i) => {
      const hidden = hiddenCharsOf(lines[i] ?? '');
      const shown = terminalClean(m);
      return hidden.length > 0 ? `${shown}  [hidden characters: ${hidden.join(' ')}]` : shown;
    })
    .join('\n');
}

export interface ExplainPr {
  repo: Repo;
  headSha: string;
  /** The pull request's changed files: the only files a ref may name. */
  files: readonly string[];
}

/** Checks, fills and stores one step's explainer. Never throws; true when stored. */
export async function recordExplain(
  ctx: Pick<ServiceContext, 'visuals' | 'mask' | 'clock' | 'log' | 'forge'>,
  i: {
    item: Pick<WorkItem, 'id' | 'key'>;
    stepId: string | null;
    stepKind: ExplainStepKind;
    raw: unknown;
    /** The pull request at the head the step read (`verify`); null before one exists. */
    pr: ExplainPr | null;
  },
): Promise<boolean> {
  const log = { key: i.item.key, step: i.stepKind };
  try {
    const checked = checkExplain(i.raw, i.pr ? i.pr.files : null, ctx.mask);
    if ('problem' in checked) {
      ctx.log.warn('explain.dropped', { ...log, rule: checked.problem.rule, where: checked.problem.at });
      return false;
    }
    if (!ctx.visuals) {
      ctx.log.warn('explain.unstored', log);
      return false;
    }
    const pr = i.pr;
    const code = pr
      ? await (async () => {
          const refs = explainRefs(checked.doc);
          const read = await readPathsAt(ctx.forge, pr.repo, pr.headSha, [...new Set(refs.map((r) => r.file))], {
            maxBytes: EXPLAIN_FILE_MAX_BYTES, // AU-20 review L5
          });
          return explainCode(refs, async (f) => read.get(f) ?? null, ctx.mask);
        })()
      : [];
    const record = StoredExplainSchema.parse({
      version: EXPLAIN_VERSION,
      stepKind: i.stepKind,
      head: pr ? pr.headSha : null,
      doc: checked.doc,
      code,
    });
    const body = JSON.stringify(record);
    if (Buffer.byteLength(body, 'utf8') > EXPLAIN_LIMITS.storedBytes) {
      ctx.log.warn('explain.dropped', { ...log, rule: 'too-large', where: '(record)' });
      return false;
    }
    const expiresAt = new Date(ctx.clock.now().getTime() + TEXT_TTL_DAYS * DAY_MS);
    await ctx.visuals.put({
      workItemId: i.item.id,
      stepId: i.stepId,
      stepKind: i.stepKind,
      visual: { kind: 'explain', name: EXPLAIN_VISUAL_NAME, body },
      expiresAt,
    });
    ctx.log.info('explain.stored', { ...log, refs: code.length });
    return true;
  } catch (e) {
    ctx.log.error('explain.store_failed', { ...log, error: e instanceof Error ? e.name : 'unknown' });
    return false;
  }
}

// ---- serve ----

/**
 * `GET /v1/items/<key>/explain.json`: the item's explainer. Not found while the pack is not
 * pinned (as AU-19's routes), for an unknown key, a hidden item or an item with none.
 */
export async function itemExplain(
  ctx: Pick<ServiceContext, 'visuals' | 'store' | 'factory' | 'log'>,
  key: string,
  door: 'cli' | 'slack' | 'mcp' | 'console',
): Promise<ExplainView> {
  const view = await storedItemVisuals(ctx, key, door);
  const v = view.visuals.find((x) => x.name === EXPLAIN_VISUAL_NAME && x.kind === 'explain');
  if (!v) throw new ApiError('not-found', 'no explainer for this item', 'unknown-visual');
  let parsed: ReturnType<typeof StoredExplainSchema.safeParse>;
  try {
    parsed = StoredExplainSchema.safeParse(JSON.parse(v.body));
  } catch {
    parsed = StoredExplainSchema.safeParse(null);
  }
  // Stored records were checked before; check again on the way out (fail closed).
  if (!parsed.success || explainDocProblem(parsed.data.doc, { prFiles: parsed.data.code.map((c) => c.file) })) {
    ctx.log.error('explain.bad_record', { key: view.key });
    throw new ApiError('not-found', 'no explainer for this item', 'unknown-visual');
  }
  const r = parsed.data;
  return { key: view.key, stepKind: r.stepKind, head: r.head, createdAt: v.createdAt, doc: r.doc, code: r.code };
}

/**
 * AU-20 review M1: the level that reads the code excerpts, the level that accepts work (Build). The
 * routes are authorized as `status` (any member); below this level the explainer is served
 * without code (`withoutCode`): the tree, its text and the refs' file and lines only.
 */
export const EXPLAIN_CODE_LEVEL = requiredLevel('accept');

/** May the call's acting person read code excerpts? No person: the configured owner (Ship). */
export function mayReadExplainCode(person: ActingPerson | undefined): boolean {
  return person === undefined || atLeast(person.level, EXPLAIN_CODE_LEVEL);
}

/** The view without code: every excerpt's `text` null (the viewer shows the ref, no lines). */
export function withoutCode(view: ExplainView): ExplainView {
  return { ...view, code: view.code.map((c) => ({ ...c, text: null })) };
}

/** The shipped viewer: one self-contained page (vanilla script and style, no external URL). */
export const EXPLAIN_VIEWER_FILE = fileURLToPath(new URL('../../static/explain.html', import.meta.url));

const CSP_META_PLACEHOLDER = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'">`;
const DATA_PLACEHOLDER = '<script type="application/json" id="explain-data">null</script>';

export interface ExplainViewer {
  template: string;
  /** `'sha256-…'` of the page's one inline script and one inline style. */
  scriptHash: string;
  styleHash: string;
  /** The policy the page carries in its meta tag (what a file opened from disk enforces). */
  metaCsp: string;
  /** The policy the API sends: the meta policy, no framing, and an opaque origin for the page. */
  headerCsp: string;
}

const sha256 = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

/** Reads a viewer template's parts and hashes; throws when it is not the expected shape. */
export function explainViewerOf(template: string): ExplainViewer {
  const scripts = [...template.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const styles = [...template.matchAll(/<style>([\s\S]*?)<\/style>/g)];
  if (scripts.length !== 1 || styles.length !== 1) throw new Error('explain viewer: one inline script and style');
  if (template.split(CSP_META_PLACEHOLDER).length !== 2 || template.split(DATA_PLACEHOLDER).length !== 2) {
    throw new Error('explain viewer: placeholders');
  }
  if (/\b(?:src|href)\s*=|url\((?!#)|@import|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i.test(template)) {
    throw new Error('explain viewer: an external reference');
  }
  const scriptHash = sha256(scripts[0]?.[1] ?? '');
  const styleHash = sha256(styles[0]?.[1] ?? '');
  const metaCsp = [
    "default-src 'none'",
    `script-src ${scriptHash}`,
    `style-src ${styleHash}`,
    'img-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    template,
    scriptHash,
    styleHash,
    metaCsp,
    headerCsp: `${metaCsp}; frame-ancestors 'none'; sandbox allow-scripts`,
  };
}

let viewer: ExplainViewer | null = null;
/** The shipped viewer, read once. */
export function explainViewer(): ExplainViewer {
  viewer ??= explainViewerOf(readFileSync(EXPLAIN_VIEWER_FILE, 'utf8'));
  return viewer;
}

/**
 * The page for `view`: the viewer with its CSP meta filled in and the view embedded as JSON data
 * (`embedJson`: `<`, `>`, `&`, U+2028 and U+2029 escaped). The page inserts every string with
 * `textContent`. Replacement is by function, so no `$` sequence in the data is ever a pattern.
 */
export function renderExplainPage(view: ExplainView, v: ExplainViewer = explainViewer()): string {
  const data = `<script type="application/json" id="explain-data">${embedJson(view)}</script>`;
  return v.template
    .replace(CSP_META_PLACEHOLDER, () => `<meta http-equiv="Content-Security-Policy" content="${v.metaCsp}">`)
    .replace(DATA_PLACEHOLDER, () => data);
}

/** The headers of the page (`GET /v1/items/<key>/explain`). */
export function explainPageHeaders(v: ExplainViewer = explainViewer()): Record<string, string> {
  return {
    'content-security-policy': v.headerCsp,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin',
  };
}
