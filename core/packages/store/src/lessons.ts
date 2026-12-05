// AU-17 (docs/poc/plan-autonomy.md §3 "It learns"): the Postgres `LessonStore` over `lessons` and
// `lesson_proposals` (`20261209000000011_learn.sql`). Fixed fields only: every input is checked
// against the api's enums and charsets before it reaches SQL (the table's CHECKs refuse it again);
// no text column exists. Both tables stay empty while `policy.spec.learn` is not `true`.
import {
  AppNameSchema,
  ITEM_ROUTES,
  type ItemRoute,
  LESSON_AREA_RE,
  LESSON_CATEGORIES,
  LESSON_DEDUPE_RE,
  LESSON_SEVERITIES,
  LESSON_SOURCES,
  LESSON_TTL_DAYS,
  type LessonAggregate,
  type LessonCategory,
  type LessonProposal,
  type LessonProposalState,
  type LessonSeverity,
  type LessonSource,
  type LessonStore,
  LOG_RETENTION_MONTHS,
  WORK_ITEM_KEY_RE,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';

const DAY_MS = 86_400_000;
const PROPOSAL_ID_RE = /^les-[0-9a-f]{16}$/;

function bad(what: string): never {
  throw new StoreInputError('lessons', what);
}

function checkApp(app: string): void {
  if (!AppNameSchema.safeParse(app).success) bad('app');
}

type AggRow = {
  source: string;
  category: string;
  area: string;
  severity: string | null;
  route: string | null;
  count: string;
  items: string;
  first: Date;
  last: Date;
};

type ProposalRow = { app: string; id: string; pr_number: number; state: string; created_at: Date };

export function lessonStore(db: Db): LessonStore {
  return {
    async record(i) {
      checkApp(i.app);
      if (!(LESSON_SOURCES as readonly string[]).includes(i.source)) bad('source');
      if (!(LESSON_CATEGORIES as readonly string[]).includes(i.category)) bad('category');
      if (typeof i.area !== 'string' || !LESSON_AREA_RE.test(i.area)) bad('area');
      if (i.severity !== null && !(LESSON_SEVERITIES as readonly string[]).includes(i.severity)) bad('severity');
      if (i.route !== null && !(ITEM_ROUTES as readonly string[]).includes(i.route)) bad('route');
      if (i.itemKey !== null && !WORK_ITEM_KEY_RE.test(i.itemKey)) bad('item key');
      if (!Number.isSafeInteger(i.count) || i.count < 1 || i.count > 1000) bad('count');
      if (typeof i.dedupe !== 'string' || !LESSON_DEDUPE_RE.test(i.dedupe)) bad('dedupe');
      if (!(i.at instanceof Date) || Number.isNaN(i.at.getTime())) bad('at');
      const expires = new Date(i.at.getTime() + LESSON_TTL_DAYS * DAY_MS);
      const rows = await db.query<{ id: string }>(
        `INSERT INTO lessons (app, source, category, area, severity, route, item_key, count, dedupe, at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (app, dedupe) DO NOTHING RETURNING id`,
        [i.app, i.source, i.category, i.area, i.severity, i.route, i.itemKey, i.count, i.dedupe, i.at, expires],
      );
      return rows.length === 1;
    },
    async aggregate(app, now) {
      if (!AppNameSchema.safeParse(app).success) return [];
      const rows = await db.query<AggRow>(
        `SELECT source, category, area, severity, route, sum(count)::bigint AS count,
                count(DISTINCT item_key)::bigint AS items, min(at) AS first, max(at) AS last
         FROM lessons WHERE app = $1 AND expires_at > $2
         GROUP BY source, category, area, severity, route
         ORDER BY count DESC, last DESC, source, category, area, severity NULLS LAST, route NULLS LAST`,
        [app, now],
      );
      return rows.map(
        (r): LessonAggregate => ({
          source: r.source as LessonSource,
          category: r.category as LessonCategory,
          area: r.area,
          severity: r.severity as LessonSeverity | null,
          route: r.route as ItemRoute | null,
          count: Number(r.count),
          items: Number(r.items),
          first: new Date(r.first),
          last: new Date(r.last),
        }),
      );
    },
    async deleteExpired(now) {
      // The service clock's expiry, and the run log's horizon by the database clock as a backstop.
      const rows = await db.query<{ id: string }>(
        `DELETE FROM lessons WHERE expires_at <= $1 OR at < now() - make_interval(months => $2) RETURNING id`,
        [now, LOG_RETENTION_MONTHS],
      );
      return rows.length;
    },
    async proposals(app) {
      if (!AppNameSchema.safeParse(app).success) return [];
      const rows = await db.query<ProposalRow>(
        `SELECT app, id, pr_number, state, created_at FROM lesson_proposals WHERE app = $1
         ORDER BY created_at DESC, id`,
        [app],
      );
      return rows.map(
        (r): LessonProposal => ({
          app: r.app,
          id: r.id,
          prNumber: r.pr_number,
          state: r.state as LessonProposalState,
          createdAt: new Date(r.created_at),
        }),
      );
    },
    async addProposal(i) {
      checkApp(i.app);
      if (!PROPOSAL_ID_RE.test(i.id)) bad('proposal ID');
      if (!Number.isSafeInteger(i.prNumber) || i.prNumber <= 0) bad('pull request number');
      const rows = await db.query<{ id: string }>(
        `INSERT INTO lesson_proposals (app, id, pr_number, state, created_at) VALUES ($1, $2, $3, 'open', $4)
         ON CONFLICT DO NOTHING RETURNING id`,
        [i.app, i.id, i.prNumber, i.at],
      );
      return rows.length === 1;
    },
    async closeProposal(i) {
      checkApp(i.app);
      if (!PROPOSAL_ID_RE.test(i.id)) bad('proposal ID');
      if (i.state !== 'declined' && i.state !== 'merged') bad('state');
      await db.query(
        `UPDATE lesson_proposals SET state = $3, updated_at = now() WHERE app = $1 AND id = $2 AND state = 'open'`,
        [i.app, i.id, i.state],
      );
    },
  };
}
