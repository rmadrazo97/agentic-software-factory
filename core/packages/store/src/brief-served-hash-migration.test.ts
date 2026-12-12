// Issue #37 acceptance for migrations/20261209000000015_brief_served_hash.sql. A brief's hash names
// its served body (`briefSha256` leaves out AU-16's stored `kind` and `risk`). Rows stored by the
// autonomy release hashed the classified body, so `factory accept` refused them. Over a database at
// the earlier migrations, with such rows written as that release wrote them: the migration rehashes
// each classified row whose hash is provably the old hash of its body (any status; hostile text
// included, so the SQL rebuild of the canonical JSON must match the api's byte for byte), leaves
// every other row as it was (unclassified, redacted, or a hash that does not match its body), and
// the rehashed draft is then accepted with the hash of the brief as served, never with the old one.
// Needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { type BriefBody, briefSha256, canonicalJson, type Store, StoreConflictError, servedBriefBody } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openStore } from './store.js';
import { ACTOR, BRIEF, baseUrl, createItem, DAY, newRun, OWNER, urlFor, withAdmin } from './testing/db.js';

const run = promisify(execFile);
const storeDir = fileURLToPath(new URL('..', import.meta.url));
const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const migrateBin = fileURLToPath(new URL('../node_modules/node-pg-migrate/bin/node-pg-migrate.js', import.meta.url));

const MIGRATION = '20261209000000015_brief_served_hash';
const created: string[] = [];

const migrationFiles = (): string[] =>
  readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

/** The hash the autonomy release stored: over the whole body, classification included. */
function legacySha(body: unknown): string {
  return createHash('sha256').update(canonicalJson(body), 'utf8').digest('hex');
}

async function migrate(url: string, count?: number): Promise<void> {
  await run(
    process.execPath,
    [
      migrateBin,
      'up',
      ...(count === undefined ? [] : [String(count)]),
      '--migrations-dir',
      'migrations',
      '--database-url-var',
      'DATABASE_URL',
    ],
    { cwd: storeDir, env: { ...process.env, DATABASE_URL: url } },
  );
}

describe('brief served hash: the migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}.sql`, 'utf8');
  it('is forward only, with one up marker on line 1', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
  it('leaves out exactly the fields the api leaves out of the served body, and drops its helper', () => {
    const served = servedBriefBody({ ...BRIEF, kind: 'bugfix', risk: 'low' });
    expect(served).toEqual(BRIEF);
    expect(text).toContain("body - 'kind' - 'risk'");
    expect(text).toMatch(/DROP FUNCTION briefs_canonical_json\(jsonb\);\s*$/);
  });
});

/** Strings the SQL rebuild must escape exactly as JSON.stringify does. */
const HOSTILE: BriefBody = {
  route: 'direct',
  title: 'Quotes " and \\ backslash, tab\tand é ü 中文 😀',
  intent: 'Line one\nline two\r\n\u0001\u001f\u007f / slash     <script>&amp;',
  acceptance: ['{"looks": "like json"}', 'ünïcödé', 'a "quoted" \\ criterion'],
  questions: [],
  kind: 'small-feature',
  risk: 'medium',
};

describe.skipIf(!baseUrl)('brief served hash (issue #37)', () => {
  let url: string;
  let s: Store;

  beforeAll(async () => {
    const name = `asf_i37_${randomBytes(6).toString('hex')}`;
    await withAdmin(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name}`));
    created.push(name);
    url = urlFor(name);
    // Every migration before this one (not "all but the newest": later ones may follow it).
    const before = migrationFiles().indexOf(`${MIGRATION}.sql`);
    expect(before).toBeGreaterThan(0);
    await migrate(url, before);
    s = await openStore({ databaseUrl: url, poolMax: 4 });
  }, 120_000);
  afterAll(async () => {
    await s?.close().catch(() => undefined);
    if (!baseUrl) return;
    await withAdmin(urlFor('postgres'), async (c) => {
      for (const name of created.splice(0)) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  /**
   * A draft as the autonomy release stored it: the classified body, hashed with its classification
   * (written as the owner: the store refuses that hash now). The item is triaged by a plain draft first.
   */
  async function legacyDraft(body: BriefBody, sha = legacySha(body)) {
    const item = await createItem(s);
    const draft = await s.insertDraftBrief({
      workItemId: item.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    await withAdmin(url, (c) =>
      c.query('UPDATE briefs SET body = $2, sha256 = $3 WHERE id = $1', [draft.id, JSON.stringify(body), sha]),
    );
    return { item, briefId: draft.id, version: draft.version };
  }

  async function shaOf(briefId: string): Promise<string> {
    const r = await withAdmin(url, (c) =>
      c.query<{ sha256: string }>('SELECT sha256 FROM briefs WHERE id = $1', [briefId]),
    );
    return String(r.rows[0]?.sha256);
  }

  it('rehashes classified rows over the served body, and only those it can prove', async () => {
    const classified: BriefBody = { ...BRIEF, kind: 'bugfix', risk: 'low' };
    const draft = await legacyDraft(classified);
    const hostile = await legacyDraft(HOSTILE);
    // Nested keys out of order, numbers and booleans: the canonical rebuild sorts at every level.
    const nested = await legacyDraft({
      ...BRIEF,
      kind: 'chore-ish',
      risk: 'high',
      zeta: { b: [2, 1.5, true, null], a: 'x' },
    } as unknown as BriefBody);
    // A hash that is not the old hash of the body (a body changed after it was hashed): kept.
    const mismatched = await legacyDraft(
      { ...BRIEF, kind: 'bugfix', risk: 'low' },
      legacySha({ ...BRIEF, title: 'Other' }),
    );
    // Unclassified: the hash is already the served one; untouched.
    const plainItem = await createItem(s);
    const plain = await s.insertDraftBrief({
      workItemId: plainItem.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    // An accepted classified brief (a rule or the tracker passed its stored hash through).
    const acceptedItem = await createItem(s);
    const acceptedBody: BriefBody = { ...BRIEF, title: 'Accepted one', kind: 'bugfix', risk: 'low' };
    const acceptedId = await withAdmin(url, async (c) => {
      const r = await c.query<{ id: string }>(
        `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
         VALUES ($1, 1, 'accepted', $2, $3, $4, now(), now() + interval '14 days') RETURNING id`,
        [acceptedItem.id, JSON.stringify(acceptedBody), legacySha(acceptedBody), OWNER],
      );
      return String(r.rows[0]?.id);
    });
    // A redacted row (body '{}'): nothing to rehash.
    const redactedItem = await createItem(s);
    const redactedSha = legacySha({ ...BRIEF, kind: 'bugfix', risk: 'low' });
    const redactedId = await withAdmin(url, async (c) => {
      const r = await c.query<{ id: string }>(
        `INSERT INTO briefs (work_item_id, version, status, body, sha256, expires_at, redacted_at)
         VALUES ($1, 1, 'superseded', '{}', $2, now() - interval '1 day', now()) RETURNING id`,
        [redactedItem.id, redactedSha],
      );
      return String(r.rows[0]?.id);
    });

    const before = await shaOf(mismatched.briefId);
    // Exactly this migration, one step up.
    await migrate(url, 1);
    const applied = await withAdmin(url, (c) =>
      c.query<{ name: string }>('SELECT name FROM pgmigrations ORDER BY id DESC LIMIT 1'),
    );
    expect(applied.rows[0]?.name).toBe(MIGRATION);

    expect(await shaOf(draft.briefId)).toBe(briefSha256(classified));
    expect(await shaOf(draft.briefId)).toBe(briefSha256(BRIEF));
    expect(await shaOf(hostile.briefId)).toBe(briefSha256(servedBriefBody(HOSTILE)));
    expect(await shaOf(hostile.briefId)).not.toBe(legacySha(HOSTILE));
    expect(await shaOf(nested.briefId)).toBe(legacySha({ ...BRIEF, zeta: { a: 'x', b: [2, 1.5, true, null] } }));
    expect(await shaOf(mismatched.briefId)).toBe(before);
    expect(await shaOf(plain.id)).toBe(briefSha256(BRIEF));
    expect(await shaOf(acceptedId)).toBe(briefSha256(acceptedBody));
    expect(await shaOf(redactedId)).toBe(redactedSha);
    // Bodies are unchanged: the classification is still stored.
    expect((await s.getBrief(draft.briefId))?.body).toEqual(classified);
    // The helper is gone.
    const fns = await withAdmin(url, (c) => c.query(`SELECT 1 FROM pg_proc WHERE proname = 'briefs_canonical_json'`));
    expect(fns.rows).toHaveLength(0);

    // The rehashed draft is accepted with the hash of the brief as served (what `factory accept`
    // recomputes), never with the old hash. The store reads every run column the later migrations
    // add (GH-104's runs.verify_incomplete), so the rest are applied before it opens a run.
    await migrate(url);
    const shown = briefSha256(servedBriefBody(classified));
    const old = refusal(
      s.acceptBrief({
        briefId: draft.briefId,
        version: draft.version,
        sha256: legacySha(classified),
        acceptedBy: OWNER,
        at: new Date(),
        run: newRun(draft.item),
        actor: ACTOR,
      }),
    );
    expect((await old).code).toBe('sha');
    const { brief } = await s.acceptBrief({
      briefId: draft.briefId,
      version: draft.version,
      sha256: shown,
      acceptedBy: OWNER,
      at: new Date(),
      run: newRun(draft.item),
      actor: ACTOR,
    });
    expect(brief).toMatchObject({ status: 'accepted', sha256: shown });
  });
});

async function refusal(p: Promise<unknown>): Promise<StoreConflictError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof StoreConflictError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}
