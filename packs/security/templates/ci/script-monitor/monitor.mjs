// biome-ignore-all lint: a generated bundle; its source is linted where it lives.
// The script-monitor sensor (plan-v1.x SEC; security README, "Proactive defence"). Copy it to
// `.github/script-monitor/monitor.mjs`. Node 22, Node built-ins only, no dependency, no model.
// Generated from core/packages/script-monitor/src/sensor/main.ts by
// packs/security/scripts/bundle-monitor.mjs. Do not edit: regenerate it.
// source-sha256: b63b6d293d7d5752da01e95d494ca8a43cfb0e3ed9f746d99fe203e6b63276a2

import { createHash, createHmac } from 'node:crypto';
import { appendFile, lstat, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// core/packages/script-monitor/src/sensor/forge.ts
var ForgeError = class extends Error {
  name = 'ForgeError';
};
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;
function isRecord$2(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
/** The GitHub REST implementation (docs.github.com/en/rest: git data, pulls, issues). */
function githubForge(fetch, o) {
  if (!REPO_RE.test(o.repo)) throw new ForgeError('repository must be owner/name');
  if (!BRANCH_RE.test(o.base)) throw new ForgeError('base branch name is not plain');
  const api = new URL(o.api);
  if (api.protocol !== 'https:') throw new ForgeError('the forge API must be https');
  const root = `${api.origin}${api.pathname.replace(/\/$/, '')}/repos/${o.repo}`;
  async function call(method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), o.timeoutMs);
    try {
      const res = await fetch(`${root}${path}`, {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${o.token}`,
          'x-github-api-version': '2022-11-28',
          ...(body === void 0 ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === void 0 ? {} : { body: JSON.stringify(body) }),
      });
      if (res.status < 200 || res.status >= 300) {
        await res.body?.cancel().catch(() => void 0);
        throw new ForgeError(`${method} ${path.split('?')[0]} answered ${res.status}`);
      }
      if (res.status === 204) return null;
      return await res.json();
    } catch (e) {
      if (e instanceof ForgeError) throw e;
      throw new ForgeError(`${method} ${path.split('?')[0]} failed`);
    } finally {
      clearTimeout(timer);
    }
  }
  function sha(v, where) {
    if (typeof v !== 'string' || !/^[0-9a-f]{40,64}$/.test(v)) throw new ForgeError(`${where}: no SHA`);
    return v;
  }
  return {
    async sensorPulls() {
      const list = await call('GET', '/pulls?state=all&sort=created&direction=desc&per_page=100');
      if (!Array.isArray(list)) throw new ForgeError('pulls: not a list');
      const out = [];
      for (const p of list) {
        if (!isRecord$2(p) || !isRecord$2(p.head) || typeof p.head.ref !== 'string') continue;
        if (!p.head.ref.startsWith('script-monitor/')) continue;
        if (typeof p.number !== 'number' || typeof p.created_at !== 'string') continue;
        out.push({
          number: p.number,
          open: p.state === 'open',
          branch: p.head.ref,
          createdAt: new Date(p.created_at),
        });
      }
      return out;
    },
    async openIssueTitles() {
      const list = await call('GET', '/issues?state=open&labels=script-monitor&per_page=100');
      if (!Array.isArray(list)) throw new ForgeError('issues: not a list');
      const out = new Set();
      for (const i of list)
        if (isRecord$2(i) && i.pull_request === void 0 && typeof i.title === 'string') out.add(i.title);
      return out;
    },
    async openChange(c) {
      if (!BRANCH_RE.test(c.branch) || !c.branch.startsWith('script-monitor/'))
        throw new ForgeError('branch outside script-monitor/');
      const ref = await call('GET', `/git/ref/heads/${encodeURIComponent(o.base)}`);
      const baseSha = sha(isRecord$2(ref) && isRecord$2(ref.object) ? ref.object.sha : void 0, 'ref');
      const commit = await call('GET', `/git/commits/${baseSha}`);
      const baseTree = sha(isRecord$2(commit) && isRecord$2(commit.tree) ? commit.tree.sha : void 0, 'commit');
      const tree = [];
      for (const f of c.files) {
        const blob = await call('POST', '/git/blobs', {
          content: Buffer.from(f.bytes).toString('base64'),
          encoding: 'base64',
        });
        tree.push({
          path: f.path,
          mode: '100644',
          type: 'blob',
          sha: sha(isRecord$2(blob) ? blob.sha : void 0, 'blob'),
        });
      }
      const newTree = await call('POST', '/git/trees', {
        base_tree: baseTree,
        tree,
      });
      const treeSha = sha(isRecord$2(newTree) ? newTree.sha : void 0, 'tree');
      const newCommit = await call('POST', '/git/commits', {
        message: c.message,
        tree: treeSha,
        parents: [baseSha],
      });
      const commitSha = sha(isRecord$2(newCommit) ? newCommit.sha : void 0, 'commit');
      await call('POST', '/git/refs', {
        ref: `refs/heads/${c.branch}`,
        sha: commitSha,
      });
      const pr = await call('POST', '/pulls', {
        title: c.title,
        head: c.branch,
        base: o.base,
        body: c.body,
      });
      const number = isRecord$2(pr) ? pr.number : void 0;
      if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1)
        throw new ForgeError('pull: no number');
      const [who, team] = c.reviewer.slice(1).split('/');
      await call(
        'POST',
        `/pulls/${number}/requested_reviewers`,
        team === void 0 ? { reviewers: [who] } : { team_reviewers: [team] },
      );
      return number;
    },
    async openIssue(i) {
      const assignees = i.owner.includes('/') ? [] : [i.owner.slice(1)];
      await call('POST', '/issues', {
        title: i.title,
        body: i.body,
        labels: ['script-monitor'],
        assignees,
      });
    },
  };
}
// core/packages/script-monitor/src/sensor/layout.ts
/** The folder in the client's repo. `.github/**` is an always-human path: no lane can merge a hash. */
const MONITOR_DIR = '.github/script-monitor';
/** The inventory, written by people only. */
const INVENTORY_FILE = 'inventory.json';
/**
 * Script and page IDs: lower case, digits and `-`, 1 to 40 characters, starting with a letter or
 * digit. Safe as a file name on every OS (no dot, slash, space or reserved word is possible except
 * the device names, refused below), as a branch segment and as an alert `id` field. 40 keeps the
 * raise key `script:<id>#<64 hex>` within the 128-character dedupe key.
 */
const ITEM_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Windows device names: refused as IDs so a copy can be checked out anywhere. */
const RESERVED_IDS = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`),
]);
/** Where the sensor keeps one script's baseline record (the only files it ever writes, with `copyPath`). */
const scriptBaselinePath = (id) => `${MONITOR_DIR}/baseline/scripts/${id}.json`;
/** The byte-exact copy of a script, for the person's diff. Withheld from every alert run's mount (SEC-1). */
const scriptCopyPath = (id) => `${MONITOR_DIR}/copies/${id}.txt`;
/** One page's security-header baseline (header values are short text, kept inline). */
const pageBaselinePath = (id) => `${MONITOR_DIR}/baseline/pages/${id}.json`;
/** Branches the sensor opens: `script-monitor/<kind>/<id>/<first 16 hex of the new hash>`. */
const BRANCH_PREFIX = 'script-monitor/';
const scriptBranch = (id, sha256) => `${BRANCH_PREFIX}script/${id}/${sha256.slice(0, 16)}`;
const pageBranch = (id, sha256) => `${BRANCH_PREFIX}page/${id}/${sha256.slice(0, 16)}`;
/** The security headers watched on each inventoried page (lower case). */
const WATCHED_HEADERS = [
  'content-security-policy',
  'content-security-policy-report-only',
  'integrity-policy',
  'integrity-policy-report-only',
];
/** Defaults the inventory may lower or raise within the bounds in `inventory.ts`. */
const DEFAULTS = {
  /** A script larger than this is a fetch failure (`too-large`), read no further. */
  maxBytes: 2097152,
  /** Per fetch, headers and body together. */
  timeoutMs: 15e3,
  /** Alerts per script per hour; over it alerts are counted and one issue is opened. */
  perScriptHourlyCap: 3,
  /** A sensor pull request older than this gets one issue (ours: security README, 7 days). */
  stalePrDays: 7,
};
/** Bytes of a header value kept in a page baseline (a CSP can be long; a hostile one is cut, never parsed). */
const HEADER_VALUE_MAX = 8192;
// core/packages/script-monitor/src/sensor/inventory.ts
var InventoryError = class extends Error {
  name = 'InventoryError';
};
const OWNER_RE = /^@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99})?$/;
const SOURCE_RE = /^[a-z][a-z0-9-]{0,31}$/;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/;
const TEXT_MAX = 300;
const ENTRIES_MAX = 200;
const USER_AGENT_DEFAULT = 'Mozilla/5.0 (X11; Linux x86_64) script-monitor/1';
function isRecord$1(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function onlyKeys(where, o, allowed) {
  for (const k of Object.keys(o))
    if (!allowed.includes(k)) throw new InventoryError(`${where}: unknown key ${JSON.stringify(k.slice(0, 40))}`);
}
function text(where, v, max = TEXT_MAX) {
  if (typeof v !== 'string' || v.trim() === '' || v.length > max || CONTROL.test(v))
    throw new InventoryError(`${where}: one line of plain text, 1 to ${max} characters`);
  return v;
}
function int(where, v, min, max, dflt) {
  if (v === void 0) return dflt;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
    throw new InventoryError(`${where}: an integer from ${min} to ${max}`);
  return v;
}
function id(where, v) {
  if (typeof v !== 'string' || !ITEM_ID_RE.test(v) || RESERVED_IDS.has(v))
    throw new InventoryError(`${where}: id must match ${ITEM_ID_RE.source} and not be a device name`);
  return v;
}
/**
 * An `https:` URL with a host name (no user info, no fragment, default port or an explicit one).
 * Returned as the WHATWG serialisation, so what is fetched is what was checked.
 */
function checkHttpsUrl(where, v) {
  if (typeof v !== 'string' || v.length > 2048 || CONTROL.test(v) || /\s/.test(v))
    throw new InventoryError(`${where}: an https URL of at most 2048 characters`);
  let u;
  try {
    u = new URL(v);
  } catch {
    throw new InventoryError(`${where}: not a URL`);
  }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.hash !== '')
    throw new InventoryError(`${where}: https only, with no user info and no fragment`);
  const last = u.hostname.split('.').pop() ?? '';
  if (!HOST_RE.test(u.hostname) || !/[a-z]/.test(last))
    throw new InventoryError(`${where}: the host must be a DNS name`);
  return u;
}
function owner(where, v) {
  if (typeof v !== 'string' || !OWNER_RE.test(v)) throw new InventoryError(`${where}: owner is @login or @org/team`);
  return v;
}
function bool(where, v) {
  if (typeof v !== 'boolean') throw new InventoryError(`${where}: true or false`);
  return v;
}
function hosts(where, v) {
  if (v === void 0) return [];
  if (!Array.isArray(v) || v.length > 50) throw new InventoryError(`${where}: a list of at most 50 host names`);
  return v.map((h, i) => {
    if (typeof h !== 'string' || !HOST_RE.test(h)) throw new InventoryError(`${where}[${i}]: a lower-case host name`);
    return h;
  });
}
function script(where, v) {
  if (!isRecord$1(v)) throw new InventoryError(`${where}: an object`);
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
function page(where, v) {
  if (!isRecord$1(v)) throw new InventoryError(`${where}: an object`);
  onlyKeys(where, v, ['id', 'url', 'owner']);
  return Object.freeze({
    id: id(`${where}.id`, v.id),
    url: checkHttpsUrl(`${where}.url`, v.url).href,
    owner: owner(`${where}.owner`, v.owner),
  });
}
function factory(v) {
  if (v === void 0 || v === null) return null;
  if (!isRecord$1(v)) throw new InventoryError('factory: an object');
  onlyKeys('factory', v, ['url', 'source']);
  const u = checkHttpsUrl('factory.url', v.url);
  if (typeof v.source !== 'string' || !SOURCE_RE.test(v.source))
    throw new InventoryError(`factory.source: must match ${SOURCE_RE.source}`);
  if (u.search !== '' || u.pathname !== `/v1/hooks/${v.source}`)
    throw new InventoryError('factory.url: must be https://<host>/v1/hooks/<source>, with no query');
  return Object.freeze({
    url: u.href,
    source: v.source,
  });
}
function instant(where, v) {
  if (v === void 0 || v === null) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v))
    throw new InventoryError(`${where}: a UTC instant like 2026-12-03T09:00:00Z`);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new InventoryError(`${where}: not a real instant`);
  return d;
}
function list(where, v, each) {
  if (v === void 0) return [];
  if (!Array.isArray(v) || v.length > ENTRIES_MAX)
    throw new InventoryError(`${where}: a list of at most ${ENTRIES_MAX}`);
  return v.map((x, i) => each(`${where}[${i}]`, x));
}
/** Parses the inventory's bytes. Throws `InventoryError` with a message that quotes no value. */
function parseInventory(bytes) {
  let raw;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new InventoryError('inventory.json: not valid UTF-8 JSON');
  }
  if (!isRecord$1(raw)) throw new InventoryError('inventory.json: an object');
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
  const seen = new Set();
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
    maxBytes: int('maxBytes', raw.maxBytes, 1024, 16777216, DEFAULTS.maxBytes),
    timeoutMs: int('timeoutMs', raw.timeoutMs, 1e3, 12e4, DEFAULTS.timeoutMs),
    userAgent: raw.userAgent === void 0 ? USER_AGENT_DEFAULT : text('userAgent', raw.userAgent, 200),
    scripts: Object.freeze(scripts),
    pages: Object.freeze(pages),
  });
}
/** Every host the inventory itself names: script URLs, their `hosts`, page URLs. */
function inventoryHosts(inv) {
  const out = new Set();
  for (const s of inv.scripts) {
    out.add(new URL(s.url).hostname);
    for (const h of s.hosts) out.add(h);
  }
  for (const p of inv.pages) out.add(new URL(p.url).hostname);
  return out;
}
// core/packages/script-monitor/src/sensor/alert.ts
const ALERT_FIELD_ORDER = [
  'script',
  'old_hash',
  'new_hash',
  'sensor_run',
  'pr',
  'old_bytes',
  'new_bytes',
  'new_host',
  'critical',
];
/** TRG's alert header names and signed base (`asf-hook-v1\n<source>\n<unix s>\n<delivery>\n` + body). */
const ALERT_HEADER_NAMES = {
  signature: 'x-asf-signature',
  delivery: 'x-asf-delivery',
  timestamp: 'x-asf-timestamp',
};
function alertBody(a) {
  const o = {};
  for (const k of ALERT_FIELD_ORDER) o[k] = a[k];
  return new TextEncoder().encode(JSON.stringify(o));
}
/**
 * The delivery ID: one per script and new hash, so a repeat of the same change is the same
 * delivery (the factory's ledger answers `duplicate`) and a new hash is a new one.
 */
const alertDeliveryId = (a) => `sm.${a.script}.${a.new_hash.slice(0, 32)}`;
function signAlertHeaders(secret, i) {
  const ts = String(Math.floor(i.unixSeconds));
  const mac = createHmac('sha256', secret)
    .update(Buffer.from(`asf-hook-v1\n${i.source}\n${ts}\n${i.deliveryId}\n`, 'utf8'))
    .update(i.body)
    .digest('hex');
  return {
    [ALERT_HEADER_NAMES.signature]: `v1=${mac}`,
    [ALERT_HEADER_NAMES.timestamp]: ts,
    [ALERT_HEADER_NAMES.delivery]: i.deliveryId,
  };
}
/**
 * Posts one alert. 2xx is accepted (TRG answers 200 for a repeated delivery, also fine); 429 is
 * the factory's own cap (counted there); anything else, or no answer, is `unreachable` or
 * `refused` and opens the "factory did not answer" issue. The answer's body is never read.
 */
async function postAlert(fetch, target, secret, alert, now, timeoutMs) {
  const body = alertBody(alert);
  const headers = signAlertHeaders(secret, {
    source: target.source,
    unixSeconds: now.getTime() / 1e3,
    deliveryId: alertDeliveryId(alert),
    body,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(target.url, {
      method: 'POST',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        ...headers,
        'content-type': 'application/json',
      },
      body,
    });
    await res.body?.cancel().catch(() => void 0);
    if (res.status >= 200 && res.status < 300) return 'accepted';
    if (res.status === 429) return 'capped';
    return 'refused';
  } catch {
    return 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}
// core/packages/script-monitor/src/sensor/baseline.ts
const HEX64 = /^[0-9a-f]{64}$/;
function isRecord(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function parseJson(bytes) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return;
  }
}
/** Null when the record is malformed or names another ID. */
function parseScriptBaseline(bytes, id) {
  const v = parseJson(bytes);
  if (!isRecord(v) || Object.keys(v).sort().join(',') !== 'bytes,hash,id,sha256,version') return null;
  if (v.version !== 1 || v.id !== id || !ITEM_ID_RE.test(id)) return null;
  if (v.hash === 'off')
    return v.sha256 === null && v.bytes === null
      ? Object.freeze({
          version: 1,
          id,
          hash: 'off',
          sha256: null,
          bytes: null,
        })
      : null;
  if (v.hash !== 'on' || typeof v.sha256 !== 'string' || !HEX64.test(v.sha256)) return null;
  if (typeof v.bytes !== 'number' || !Number.isSafeInteger(v.bytes) || v.bytes < 0) return null;
  return Object.freeze({
    version: 1,
    id,
    hash: 'on',
    sha256: v.sha256,
    bytes: v.bytes,
  });
}
function parsePageBaseline(bytes, id) {
  const v = parseJson(bytes);
  if (!isRecord(v) || Object.keys(v).sort().join(',') !== 'headers,id,version') return null;
  if (v.version !== 1 || v.id !== id || !isRecord(v.headers)) return null;
  const h = v.headers;
  if (Object.keys(h).sort().join(',') !== [...WATCHED_HEADERS].sort().join(',')) return null;
  const headers = Object.create(null);
  for (const name of WATCHED_HEADERS) {
    const x = h[name];
    if (x !== null && (typeof x !== 'string' || x.length > 8192)) return null;
    headers[name] = x;
  }
  return Object.freeze({
    version: 1,
    id,
    headers: Object.freeze(headers),
  });
}
/** Stable bytes: fixed key order, two-space indent, final newline (one line per key, for a small diff). */
function scriptBaselineBytes(b) {
  const o = {
    version: 1,
    id: b.id,
    hash: b.hash,
    sha256: b.sha256,
    bytes: b.bytes,
  };
  return new TextEncoder().encode(`${JSON.stringify(o, null, 2)}\n`);
}
function pageBaselineBytes(b) {
  const headers = {};
  for (const name of WATCHED_HEADERS) headers[name] = b.headers[name];
  return new TextEncoder().encode(
    `${JSON.stringify(
      {
        version: 1,
        id: b.id,
        headers,
      },
      null,
      2,
    )}\n`,
  );
}
// core/packages/script-monitor/src/sensor/fetch.ts
const sha256Hex = (b) => createHash('sha256').update(b).digest('hex');
function watched(res) {
  const out = Object.create(null);
  for (const name of WATCHED_HEADERS) {
    const v = res.headers.get(name);
    out[name] = v === null ? null : v.slice(0, HEADER_VALUE_MAX);
  }
  return out;
}
async function cancel(res) {
  try {
    await res.body?.cancel();
  } catch {}
}
/** One GET. Never throws: every failure is a `FetchFailure` (the caller opens one issue for it). */
async function fetchBounded(fetch, url, limits) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  try {
    let res;
    try {
      res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': limits.userAgent,
          accept: '*/*',
          'cache-control': 'no-cache',
        },
      });
    } catch {
      return {
        ok: false,
        failure: controller.signal.aborted ? 'timeout' : 'network',
        status: null,
      };
    }
    if (res.status >= 300 && res.status < 400) {
      await cancel(res);
      return {
        ok: false,
        failure: 'redirect',
        status: res.status,
      };
    }
    if (res.status !== 200) {
      await cancel(res);
      return {
        ok: false,
        failure: 'status',
        status: res.status,
      };
    }
    const headers = watched(res);
    if (limits.headersOnly) {
      await cancel(res);
      const empty = new Uint8Array(0);
      return {
        ok: true,
        bytes: empty,
        sha256: sha256Hex(empty),
        headers,
      };
    }
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > limits.maxBytes) {
      await cancel(res);
      return {
        ok: false,
        failure: 'too-large',
        status: 200,
      };
    }
    const reader = res.body?.getReader();
    const chunks = [];
    let total = 0;
    if (reader)
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > limits.maxBytes) {
            await reader.cancel().catch(() => void 0);
            return {
              ok: false,
              failure: 'too-large',
              status: 200,
            };
          }
          chunks.push(value);
        }
      } catch {
        return {
          ok: false,
          failure: controller.signal.aborted ? 'timeout' : 'network',
          status: 200,
        };
      }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
    return {
      ok: true,
      bytes,
      sha256: sha256Hex(bytes),
      headers,
    };
  } finally {
    clearTimeout(timer);
  }
}
// core/packages/script-monitor/src/sensor/hosts.ts
const URL_HOST = /(?:https?|wss?):\/\/([a-z0-9.-]{1,253})/gi;
/** Distinct hosts kept per script: a file listing more is itself worth the flag. */
const HOSTS_MAX = 500;
function referencedHosts(bytes) {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  const hosts = new Set();
  for (const m of text.matchAll(URL_HOST)) {
    const h = m[1].toLowerCase().replace(/\.+$/, '');
    if (h === '' || h.startsWith('.') || h.includes('..')) continue;
    hosts.add(h);
    if (hosts.size > HOSTS_MAX)
      return {
        hosts,
        truncated: true,
      };
  }
  return {
    hosts,
    truncated: false,
  };
}
/** True when the copy names a host the inventory does not (or names too many to tell). */
function namesNewHost(bytes, known) {
  const { hosts, truncated } = referencedHosts(bytes);
  if (truncated) return true;
  for (const h of hosts) if (!known.has(h)) return true;
  return false;
}
// core/packages/script-monitor/src/sensor/monitor.ts
const HOUR_MS = 36e5;
const DAY_MS = 24 * HOUR_MS;
function issueBody(lines) {
  return `${lines.join('\n')}\n\nOpened by the script monitor. No model was involved.\n`;
}
async function runMonitor(inv, deps) {
  const items = [];
  const issuesOpened = [];
  const alertsSent = [];
  const errors = [];
  const known = inventoryHosts(inv);
  let pulls;
  let openIssues;
  try {
    pulls = await deps.forge.sensorPulls();
    openIssues = new Set(await deps.forge.openIssueTitles());
  } catch (e) {
    return {
      items,
      issuesOpened,
      alertsSent,
      errors: [`forge: ${e.message}`],
    };
  }
  async function issue(title, lines, owner) {
    if (openIssues.has(title)) return;
    try {
      await deps.forge.openIssue({
        title,
        body: issueBody(lines),
        owner,
      });
      openIssues.add(title);
      issuesOpened.push(title);
    } catch (e) {
      errors.push(`issue: ${e.message}`);
    }
  }
  async function change(branch, files, title, body, owner) {
    try {
      const n = await deps.forge.openChange({
        branch,
        files,
        message: title,
        title,
        body,
        reviewer: owner,
      });
      pulls.unshift({
        number: n,
        open: true,
        branch,
        createdAt: deps.now(),
      });
      return n;
    } catch (e) {
      errors.push(`pull request: ${e.message}`);
      return null;
    }
  }
  const seen = (branch) => pulls.some((p) => p.branch === branch);
  const limits = {
    maxBytes: inv.maxBytes,
    timeoutMs: inv.timeoutMs,
    userAgent: inv.userAgent,
  };
  for (const s of inv.scripts) items.push(await checkScript(s));
  for (const p of inv.pages) items.push(await checkPage(p));
  const now = deps.now().getTime();
  for (const p of pulls)
    if (p.open && now - p.createdAt.getTime() > DEFAULTS.stalePrDays * DAY_MS) {
      const owner = ownerOfBranch(inv, p.branch);
      await issue(
        `Script monitor pull request waiting over ${DEFAULTS.stalePrDays} days: #${p.number}`,
        [
          `Pull request #${p.number} from the script monitor has had no decision for over ${DEFAULTS.stalePrDays} days.`,
          'Until it is merged or closed, the baseline does not match what the page loads.',
        ],
        owner,
      );
    }
  return {
    items,
    issuesOpened,
    alertsSent,
    errors,
  };
  async function readBaseline(path, parse) {
    const bytes = await deps.readRepoFile(path);
    if (bytes === null) return null;
    return parse(bytes) ?? 'bad';
  }
  async function checkScript(s) {
    const r = (state, o = {}) => ({
      kind: 'script',
      id: s.id,
      state,
      oldHash: null,
      newHash: null,
      pr: null,
      alert: null,
      ...o,
    });
    const base = await readBaseline(scriptBaselinePath(s.id), (b) => parseScriptBaseline(b, s.id));
    if (base === 'bad') {
      await issue(
        `Script monitor baseline unreadable: ${s.id}`,
        [`The baseline record for \`${s.id}\` does not parse. The script is not compared until it is fixed.`],
        s.owner,
      );
      return r('baseline-unreadable');
    }
    const got = await fetchBounded(deps.fetch, s.url, limits);
    if (!got.ok) {
      await issue(
        got.status === 404 || got.status === 410 ? `Script disappeared: ${s.id}` : `Script fetch failed: ${s.id}`,
        [
          `Script \`${s.id}\` (${s.url}) could not be fetched: ${got.failure}${got.status ? `, status ${got.status}` : ''}.`,
        ],
        s.owner,
      );
      return r('fetch-failed', { oldHash: base?.sha256 ?? null });
    }
    if (s.hash === 'off') {
      if (base !== null && base.hash === 'off') return r('presence-only');
      const bytes = scriptBaselineBytes({
        version: 1,
        id: s.id,
        hash: 'off',
        sha256: null,
        bytes: null,
      });
      const branch = scriptBranch(s.id, sha256Hex(bytes));
      if (seen(branch)) return r('already-seen');
      const pr = await change(
        branch,
        [
          {
            path: scriptBaselinePath(s.id),
            bytes,
          },
        ],
        `Unverified script change: ${s.id} (presence only)`,
        prBody(
          s,
          base?.sha256 ?? null,
          null,
          'The inventory marks this script `hash: off`: only its presence is watched from now on.',
        ),
        s.owner,
      );
      return r(pr === null ? 'forge-error' : 'first-copy', { pr });
    }
    const record = {
      version: 1,
      id: s.id,
      hash: 'on',
      sha256: got.sha256,
      bytes: got.bytes.byteLength,
    };
    const files = [
      {
        path: scriptBaselinePath(s.id),
        bytes: scriptBaselineBytes(record),
      },
      {
        path: scriptCopyPath(s.id),
        bytes: got.bytes,
      },
    ];
    const branch = scriptBranch(s.id, got.sha256);
    if (base === null || base.hash === 'off' || base.sha256 === null || base.bytes === null) {
      if (seen(branch)) return r('already-seen', { newHash: got.sha256 });
      const pr = await change(
        branch,
        files,
        `Unverified script change: ${s.id} (first copy)`,
        prBody(s, null, got.sha256, 'This is the first copy the monitor records for this script.'),
        s.owner,
      );
      return r(pr === null ? 'forge-error' : 'first-copy', {
        newHash: got.sha256,
        pr,
      });
    }
    if (base.sha256 === got.sha256)
      return r('unchanged', {
        oldHash: base.sha256,
        newHash: got.sha256,
      });
    const hashes = {
      oldHash: base.sha256,
      newHash: got.sha256,
    };
    if (seen(branch)) return r('already-seen', hashes);
    const pr = await change(
      branch,
      files,
      `Unverified script change: ${s.id}`,
      prBody(s, base.sha256, got.sha256, null),
      s.owner,
    );
    if (pr === null) return r('forge-error', hashes);
    if (s.critical)
      await issue(
        `Critical script changed: ${s.id} (${got.sha256.slice(0, 12)})`,
        [
          `Script \`${s.id}\` is marked critical and changed. Pull request #${pr} holds the new copy.`,
          'Review the diff before anything else. No removal is proposed for a critical script: a person decides any change.',
        ],
        s.owner,
      );
    const alert = {
      script: s.id,
      old_hash: base.sha256,
      new_hash: got.sha256,
      sensor_run: deps.runId,
      pr,
      old_bytes: base.bytes,
      new_bytes: got.bytes.byteLength,
      new_host: namesNewHost(got.bytes, known),
      critical: s.critical,
    };
    return r('changed', {
      ...hashes,
      pr,
      alert: await sendAlert(s, alert),
    });
  }
  async function sendAlert(s, alert) {
    if (inv.factory === null || deps.alertSecret === null) return 'no-factory';
    const now = deps.now();
    if (inv.logOnlyUntil !== null && now.getTime() < inv.logOnlyUntil.getTime()) return 'log-only';
    const prefix = `${BRANCH_PREFIX}script/${s.id}/`;
    if (
      pulls.filter((p) => p.branch.startsWith(prefix) && now.getTime() - p.createdAt.getTime() < HOUR_MS).length >
      inv.perScriptHourlyCap
    ) {
      await issue(
        `Script alerts capped: ${s.id}`,
        [
          `Script \`${s.id}\` changed more than ${inv.perScriptHourlyCap} times within an hour.`,
          'Further changes this hour open their pull requests but send no alert to the factory.',
          `If it changes on every fetch, a person may mark it \`hash: off\` in the inventory (owner ${s.owner}).`,
        ],
        s.owner,
      );
      return 'capped';
    }
    const res = await postAlert(deps.fetch, inv.factory, deps.alertSecret, alert, now, inv.timeoutMs);
    if (res === 'accepted') {
      alertsSent.push(alert);
      return 'sent';
    }
    if (res === 'capped') return 'factory-capped';
    await issue(
      'Script monitor: the factory did not answer',
      [
        `An alert for script \`${s.id}\` was not accepted (${res}). Its pull request is open; review it as usual.`,
        'Check the factory hook source and the alert secret.',
      ],
      s.owner,
    );
    return 'not-answered';
  }
  async function checkPage(p) {
    const r = (state, o = {}) => ({
      kind: 'page',
      id: p.id,
      state,
      oldHash: null,
      newHash: null,
      pr: null,
      alert: null,
      ...o,
    });
    const base = await readBaseline(pageBaselinePath(p.id), (b) => parsePageBaseline(b, p.id));
    if (base === 'bad') {
      await issue(
        `Script monitor baseline unreadable: ${p.id}`,
        [`The header baseline for page \`${p.id}\` does not parse. It is not compared until it is fixed.`],
        p.owner,
      );
      return r('baseline-unreadable');
    }
    const got = await fetchBounded(deps.fetch, p.url, {
      ...limits,
      headersOnly: true,
    });
    if (!got.ok) {
      await issue(
        got.status === 404 || got.status === 410 ? `Page disappeared: ${p.id}` : `Page fetch failed: ${p.id}`,
        [
          `Page \`${p.id}\` (${p.url}) could not be fetched: ${got.failure}${got.status ? `, status ${got.status}` : ''}.`,
        ],
        p.owner,
      );
      return r('fetch-failed');
    }
    const bytes = pageBaselineBytes({
      version: 1,
      id: p.id,
      headers: got.headers,
    });
    const newHash = sha256Hex(bytes);
    const oldHash = base === null ? null : sha256Hex(pageBaselineBytes(base));
    if (oldHash === newHash)
      return r('unchanged', {
        oldHash,
        newHash,
      });
    const branch = pageBranch(p.id, newHash);
    if (seen(branch))
      return r('already-seen', {
        oldHash,
        newHash,
      });
    const moved = [];
    if (base !== null)
      for (const name of WATCHED_HEADERS) {
        if (base.headers[name] === null && got.headers[name] !== null)
          moved.push({
            name,
            how: 'appeared',
          });
        if (base.headers[name] !== null && got.headers[name] === null)
          moved.push({
            name,
            how: 'disappeared',
          });
      }
    const pr = await change(
      branch,
      [
        {
          path: pageBaselinePath(p.id),
          bytes,
        },
      ],
      base === null
        ? `Unverified security header change: ${p.id} (first copy)`
        : `Unverified security header change: ${p.id}`,
      [
        `Page \`${p.id}\`: ${p.url}`,
        `Owner: ${p.owner}`,
        '',
        'The security headers this page sent differ from the baseline. This pull request records them.',
        'It carries no verdict. Merge it only once you know why they changed.',
        '',
        'Opened by the script monitor. No model was involved.',
      ].join('\n'),
      p.owner,
    );
    for (const m of moved)
      await issue(
        `Security header ${m.how}: ${p.id} ${m.name}`,
        [
          `Page \`${p.id}\` (${p.url}): \`${m.name}\` ${m.how}.${pr === null ? '' : ` Pull request #${pr} records it.`}`,
        ],
        p.owner,
      );
    return r(pr === null ? 'forge-error' : base === null ? 'first-copy' : 'changed', {
      oldHash,
      newHash,
      pr,
    });
  }
}
/** The pull request text: inventory fields and hashes only. It carries no verdict and no model text. */
function prBody(s, oldHash, newHash, note) {
  return [
    `Script \`${s.id}\`: ${s.url}`,
    `Owner: ${s.owner}${s.critical ? ' (critical)' : ''}`,
    `Why the page loads it: ${s.reason}`,
    `What breaks without it: ${s.breaks}`,
    `Old hash: ${oldHash ?? 'none'}`,
    `New hash: ${newHash ?? 'not hashed'}`,
    '',
    ...(note === null ? [] : [note, '']),
    'The monitor fetched a copy that differs from the baseline. This pull request records it.',
    'It carries no verdict. Review the diff of the copy before merging: merging accepts the new copy as the baseline.',
    '',
    'Opened by the script monitor. No model was involved.',
  ].join('\n');
}
function ownerOfBranch(inv, branch) {
  const parts = branch.split('/');
  const id = parts[2];
  return (
    (parts[1] === 'page' ? inv.pages.find((p) => p.id === id) : inv.scripts.find((s) => s.id === id))?.owner ??
    inv.scripts[0]?.owner ??
    inv.pages[0]?.owner ??
    '@ghost'
  );
}
// core/packages/script-monitor/src/sensor/main.ts
/** A repo file the sensor reads (inventory, baselines) is small; a bigger one is refused. */
const REPO_FILE_MAX = 1048576;
const RUN_ID_RE = /^[0-9]{1,20}$/;
/** TRG refuses hook secrets shorter than this; the sensor checks first, so a short one fails here. */
const SECRET_MIN_BYTES = 32;
/** Reads `path` (repo-relative, built from inventory IDs) under `workspace`: a regular file, no link. */
function repoReader(workspace) {
  const root = resolve(workspace);
  return async (path) => {
    const full = resolve(root, path);
    const rel = relative(root, full);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error('path outside the checkout');
    let st;
    try {
      st = await lstat(full);
    } catch {
      return null;
    }
    if (!st.isFile() || st.size > REPO_FILE_MAX) throw new Error(`${path}: not a small regular file`);
    return new Uint8Array(await readFile(full));
  };
}
function summaryMarkdown(report) {
  const short = (h) => (h === null ? '-' : h.slice(0, 12));
  return [
    '## Script monitor',
    '',
    '| Kind | ID | State | Old | New | Pull request | Alert |',
    '|---|---|---|---|---|---|---|',
    ...report.items.map(
      (i) =>
        `| ${i.kind} | ${i.id} | ${i.state} | ${short(i.oldHash)} | ${short(i.newHash)} | ${i.pr === null ? '-' : `#${i.pr}`} | ${i.alert ?? '-'} |`,
    ),
    '',
    `Issues opened: ${report.issuesOpened.length}. Alerts sent: ${report.alertsSent.length}. Errors: ${report.errors.length}.`,
    '',
  ].join('\n');
}
async function main(env, deps) {
  const read = repoReader(env.GITHUB_WORKSPACE ?? process.cwd());
  let inv;
  try {
    const bytes = await read(join(MONITOR_DIR, INVENTORY_FILE));
    if (bytes === null) throw new InventoryError(`${MONITOR_DIR}/${INVENTORY_FILE} is missing`);
    inv = parseInventory(bytes);
  } catch (e) {
    deps.log(`script-monitor: ${e instanceof InventoryError ? e.message : 'the inventory could not be read'}`);
    return 1;
  }
  const runId = env.GITHUB_RUN_ID ?? '';
  if (!RUN_ID_RE.test(runId)) {
    deps.log('script-monitor: GITHUB_RUN_ID is not a run number');
    return 1;
  }
  let secret = null;
  if (inv.factory !== null) {
    const s = env.ASF_ALERT_SECRET ?? '';
    if (Buffer.byteLength(s, 'utf8') < SECRET_MIN_BYTES) {
      deps.log(
        `script-monitor: the inventory names a factory, but ASF_ALERT_SECRET is missing or under ${SECRET_MIN_BYTES} bytes`,
      );
      return 1;
    }
    secret = new Uint8Array(Buffer.from(s, 'utf8'));
  }
  let forge;
  try {
    forge =
      deps.forge ??
      githubForge(deps.fetch, {
        api: env.GITHUB_API_URL ?? 'https://api.github.com',
        repo: env.GITHUB_REPOSITORY ?? '',
        base: env.BASE_BRANCH ?? '',
        token: env.GITHUB_TOKEN ?? '',
        timeoutMs: inv.timeoutMs,
      });
  } catch (e) {
    deps.log(`script-monitor: ${e.message}`);
    return 1;
  }
  const report = await runMonitor(inv, {
    fetch: deps.fetch,
    forge,
    readRepoFile: read,
    now: deps.now,
    runId,
    alertSecret: secret,
  });
  const summary = summaryMarkdown(report);
  deps.log(summary);
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, summary);
  for (const e of report.errors) deps.log(`script-monitor: ${e}`);
  return report.errors.length === 0 ? 0 : 1;
}
if (process.argv[1] !== void 0 && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.env, {
    fetch: (url, init) => globalThis.fetch(url, init),
    now: () => new Date(),
    log: (line) => console.log(line),
  }).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      console.log('script-monitor: failed');
      process.exitCode = 1;
    },
  );

export { main, repoReader, summaryMarkdown };
