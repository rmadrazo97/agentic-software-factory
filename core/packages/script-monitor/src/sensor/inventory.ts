// The inventory (`.github/script-monitor/inventory.json`): written by people, read from the
// protected branch. Parsed strictly: an unknown key, a bad ID, a non-https URL or a duplicate is a
// configuration error, and the sensor then does nothing but fail its job (fail closed, red run).
// No YAML: the sensor has no dependency, and JSON needs no parser of ours.
import { DEFAULTS, ITEM_ID_RE, RESERVED_IDS } from './layout.js';

export interface ScriptEntry {
  /** File, branch and alert name. See `ITEM_ID_RE`. */
  readonly id: string;
  readonly url: string;
  /** `@login` or `@org/team`: the reviewer of the sensor's pull request and the assignee of its issues. */
  readonly owner: string;
  /** Why the page loads it, and what breaks if it is removed: for people, never parsed. */
  readonly reason: string;
  readonly breaks: string;
  /** Payment, login or 3-D Secure: any change opens an issue, and no removal is ever proposed for it. */
  readonly critical: boolean;
  /** `off`: the script differs on every fetch; only its presence is watched (security README, flood control). */
  readonly hash: 'on' | 'off';
  /** Hosts the script is known to reference. A host outside these (and the inventory's) sets `new_host`. */
  readonly hosts: readonly string[];
}

export interface PageEntry {
  readonly id: string;
  readonly url: string;
  readonly owner: string;
}

export interface FactoryTarget {
  /** The factory's `alert` endpoint, `https://<host>/v1/hooks/<source>`. */
  readonly url: string;
  /** The hook source name, signed into every delivery. */
  readonly source: string;
}

export interface Inventory {
  readonly version: 1;
  /** Absent: the sensor works without the factory (no alert is sent). */
  readonly factory: FactoryTarget | null;
  /** Until this instant no alert is sent (the 48-hour log-only start); pull requests and issues still open. */
  readonly logOnlyUntil: Date | null;
  readonly perScriptHourlyCap: number;
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly userAgent: string;
  readonly scripts: readonly ScriptEntry[];
  readonly pages: readonly PageEntry[];
}

export class InventoryError extends Error {
  override readonly name = 'InventoryError';
}

const OWNER_RE = /^@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99})?$/;
const SOURCE_RE = /^[a-z][a-z0-9-]{0,31}$/;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/;
const TEXT_MAX = 300;
const ENTRIES_MAX = 200;
const USER_AGENT_DEFAULT = 'Mozilla/5.0 (X11; Linux x86_64) script-monitor/1';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function onlyKeys(where: string, o: Record<string, unknown>, allowed: readonly string[]): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) throw new InventoryError(`${where}: unknown key ${JSON.stringify(k.slice(0, 40))}`);
  }
}

function text(where: string, v: unknown, max = TEXT_MAX): string {
  if (typeof v !== 'string' || v.trim() === '' || v.length > max || CONTROL.test(v)) {
    throw new InventoryError(`${where}: one line of plain text, 1 to ${max} characters`);
  }
  return v;
}

function int(where: string, v: unknown, min: number, max: number, dflt: number): number {
  if (v === undefined) return dflt;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) {
    throw new InventoryError(`${where}: an integer from ${min} to ${max}`);
  }
  return v;
}

function id(where: string, v: unknown): string {
  if (typeof v !== 'string' || !ITEM_ID_RE.test(v) || RESERVED_IDS.has(v)) {
    throw new InventoryError(`${where}: id must match ${ITEM_ID_RE.source} and not be a device name`);
  }
  return v;
}

/**
 * An `https:` URL with a host name (no user info, no fragment, default port or an explicit one).
 * Returned as the WHATWG serialisation, so what is fetched is what was checked.
 */
export function checkHttpsUrl(where: string, v: unknown): URL {
  if (typeof v !== 'string' || v.length > 2048 || CONTROL.test(v) || /\s/.test(v)) {
    throw new InventoryError(`${where}: an https URL of at most 2048 characters`);
  }
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new InventoryError(`${where}: not a URL`);
  }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.hash !== '') {
    throw new InventoryError(`${where}: https only, with no user info and no fragment`);
  }
  // A DNS name whose last label holds a letter: no IP literal (a CI runner must not be pointed at
  // its own network by an address).
  const last = u.hostname.split('.').pop() ?? '';
  if (!HOST_RE.test(u.hostname) || !/[a-z]/.test(last)) {
    throw new InventoryError(`${where}: the host must be a DNS name`);
  }
  return u;
}

function owner(where: string, v: unknown): string {
  if (typeof v !== 'string' || !OWNER_RE.test(v)) throw new InventoryError(`${where}: owner is @login or @org/team`);
  return v;
}

function bool(where: string, v: unknown): boolean {
  if (typeof v !== 'boolean') throw new InventoryError(`${where}: true or false`);
  return v;
}

function hosts(where: string, v: unknown): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 50) throw new InventoryError(`${where}: a list of at most 50 host names`);
  return v.map((h, i) => {
    if (typeof h !== 'string' || !HOST_RE.test(h)) throw new InventoryError(`${where}[${i}]: a lower-case host name`);
    return h;
  });
}

function script(where: string, v: unknown): ScriptEntry {
  if (!isRecord(v)) throw new InventoryError(`${where}: an object`);
  onlyKeys(where, v, ['id', 'url', 'owner', 'reason', 'breaks', 'critical', 'hash', 'hosts']);
  const hash = v.hash ?? 'on';
  if (hash !== 'on' && hash !== 'off') throw new InventoryError(`${where}.hash: "on" or "off"`);
  return Object.freeze({
    id: id(`${where}.id`, v.id),
    url: checkHttpsUrl(`${where}.url`, v.url).href,
    owner: owner(`${where}.owner`, v.owner),
    reason: text(`${where}.reason`, v.reason),
    breaks: text(`${where}.breaks`, v.breaks),
    critical: bool(`${where}.critical`, v.critical),
    hash,
    hosts: Object.freeze(hosts(`${where}.hosts`, v.hosts)),
  });
}

function page(where: string, v: unknown): PageEntry {
  if (!isRecord(v)) throw new InventoryError(`${where}: an object`);
  onlyKeys(where, v, ['id', 'url', 'owner']);
  return Object.freeze({
    id: id(`${where}.id`, v.id),
    url: checkHttpsUrl(`${where}.url`, v.url).href,
    owner: owner(`${where}.owner`, v.owner),
  });
}

function factory(v: unknown): FactoryTarget | null {
  if (v === undefined || v === null) return null;
  if (!isRecord(v)) throw new InventoryError('factory: an object');
  onlyKeys('factory', v, ['url', 'source']);
  const u = checkHttpsUrl('factory.url', v.url);
  if (typeof v.source !== 'string' || !SOURCE_RE.test(v.source)) {
    throw new InventoryError(`factory.source: must match ${SOURCE_RE.source}`);
  }
  if (u.search !== '' || u.pathname !== `/v1/hooks/${v.source}`) {
    throw new InventoryError('factory.url: must be https://<host>/v1/hooks/<source>, with no query');
  }
  return Object.freeze({ url: u.href, source: v.source });
}

function instant(where: string, v: unknown): Date | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)) {
    throw new InventoryError(`${where}: a UTC instant like 2026-12-03T09:00:00Z`);
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new InventoryError(`${where}: not a real instant`);
  return d;
}

function list<T>(where: string, v: unknown, each: (w: string, x: unknown) => T): T[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > ENTRIES_MAX)
    throw new InventoryError(`${where}: a list of at most ${ENTRIES_MAX}`);
  return v.map((x, i) => each(`${where}[${i}]`, x));
}

/** Parses the inventory's bytes. Throws `InventoryError` with a message that quotes no value. */
export function parseInventory(bytes: Uint8Array): Inventory {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new InventoryError('inventory.json: not valid UTF-8 JSON');
  }
  if (!isRecord(raw)) throw new InventoryError('inventory.json: an object');
  onlyKeys('inventory', raw, [
    'version',
    'factory',
    'logOnlyUntil',
    'perScriptHourlyCap',
    'maxBytes',
    'timeoutMs',
    'userAgent',
    'scripts',
    'pages',
  ]);
  if (raw.version !== 1) throw new InventoryError('inventory.version: must be 1');
  const scripts = list('scripts', raw.scripts, script);
  const pages = list('pages', raw.pages, page);
  const seen = new Set<string>();
  for (const e of [...scripts, ...pages]) {
    if (seen.has(e.id)) throw new InventoryError(`inventory: id ${e.id} is used twice`);
    seen.add(e.id);
  }
  if (scripts.length + pages.length === 0) throw new InventoryError('inventory: no script and no page');
  return Object.freeze({
    version: 1,
    factory: factory(raw.factory),
    logOnlyUntil: instant('logOnlyUntil', raw.logOnlyUntil),
    perScriptHourlyCap: int('perScriptHourlyCap', raw.perScriptHourlyCap, 1, 60, DEFAULTS.perScriptHourlyCap),
    maxBytes: int('maxBytes', raw.maxBytes, 1024, 16 * 1024 * 1024, DEFAULTS.maxBytes),
    timeoutMs: int('timeoutMs', raw.timeoutMs, 1000, 120_000, DEFAULTS.timeoutMs),
    userAgent: raw.userAgent === undefined ? USER_AGENT_DEFAULT : text('userAgent', raw.userAgent, 200),
    scripts: Object.freeze(scripts),
    pages: Object.freeze(pages),
  });
}

/** Every host the inventory itself names: script URLs, their `hosts`, page URLs. */
export function inventoryHosts(inv: Inventory): ReadonlySet<string> {
  const out = new Set<string>();
  for (const s of inv.scripts) {
    out.add(new URL(s.url).hostname);
    for (const h of s.hosts) out.add(h);
  }
  for (const p of inv.pages) out.add(new URL(p.url).hostname);
  return out;
}
