// The ratchet's own config, `.github/code-health/ratchet.json`, read from the merge base only
// (never from the head under review). Strict: an unknown key, tool or duplicate is `bad-config`,
// which is red. The tools' configs sit beside it (`biome.json`, `.jscpd.json`) and are passed by
// explicit path, so nothing in the app's tree can move a limit (code health §1).

/** Where every limit lives: an always-human path. */
export const CONFIG_DIR = '.github/code-health';
export const CONFIG_FILE = 'ratchet.json';

/** Ring 0's adapters (plan-v0.5 3.4 step 2). */
export const TOOL_IDS = ['biome', 'biome-suppressions', 'jscpd'] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export interface ToolConfig {
  id: ToolId;
  /** Shown, never failing. */
  reportOnly: boolean;
  /** The pinned version the workflow installs; the adapter refuses another. Null: not checked. */
  version: string | null;
}

export interface RatchetConfig {
  version: 1;
  tools: ToolConfig[];
}

export type ConfigResult = { ok: true; config: RatchetConfig } | { ok: false; detail: string };

const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function onlyKeys(o: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(o).every((k) => keys.includes(k));
}

export function parseRatchetConfig(text: string): ConfigResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, detail: 'not JSON' };
  }
  if (!isRecord(raw) || !onlyKeys(raw, ['version', 'tools'])) return { ok: false, detail: 'unknown key' };
  if (raw.version !== 1) return { ok: false, detail: 'version must be 1' };
  if (!Array.isArray(raw.tools)) return { ok: false, detail: 'tools must be a list' };
  const tools: ToolConfig[] = [];
  for (const t of raw.tools) {
    if (!isRecord(t) || !onlyKeys(t, ['id', 'reportOnly', 'version'])) return { ok: false, detail: 'bad tool entry' };
    if (typeof t.id !== 'string' || !(TOOL_IDS as readonly string[]).includes(t.id)) {
      return { ok: false, detail: 'unknown tool' };
    }
    if (tools.some((x) => x.id === t.id)) return { ok: false, detail: 'duplicate tool' };
    if (t.reportOnly !== undefined && typeof t.reportOnly !== 'boolean') {
      return { ok: false, detail: 'reportOnly must be true or false' };
    }
    if (t.version !== undefined && (typeof t.version !== 'string' || !VERSION.test(t.version))) {
      return { ok: false, detail: 'bad version' };
    }
    tools.push({
      id: t.id as ToolId,
      reportOnly: t.reportOnly === true,
      version: (t.version as string | undefined) ?? null,
    });
  }
  if (tools.length === 0) return { ok: false, detail: 'no tool' };
  return { ok: true, config: { version: 1, tools } };
}
