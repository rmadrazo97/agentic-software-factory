// Test support for AU-17: an in-memory `LessonStore` with the Postgres store's rules (one lesson per
// app and dedupe key, expiry at `LESSON_TTL_DAYS`, declined and merged proposals final). It keeps
// every recorded input, so a test can check that no text reached a lesson.
import {
  LESSON_TTL_DAYS,
  type LessonAggregate,
  type LessonInput,
  type LessonProposal,
  type LessonStore,
} from '@asf/api';

const DAY_MS = 86_400_000;

export class MemoryLessons implements LessonStore {
  readonly rows: LessonInput[] = [];
  readonly calls: string[] = [];
  readonly list: LessonProposal[] = [];

  async record(i: LessonInput): Promise<boolean> {
    this.calls.push('record');
    if (this.rows.some((r) => r.app === i.app && r.dedupe === i.dedupe)) return false;
    this.rows.push({ ...i });
    return true;
  }

  async aggregate(app: string, now: Date): Promise<LessonAggregate[]> {
    this.calls.push('aggregate');
    const live = this.rows.filter((r) => r.app === app && r.at.getTime() + LESSON_TTL_DAYS * DAY_MS > now.getTime());
    const groups = new Map<string, LessonAggregate & { keys: Set<string> }>();
    for (const r of live) {
      const k = [r.source, r.category, r.area, r.severity, r.route].join('|');
      const g = groups.get(k) ?? {
        source: r.source,
        category: r.category,
        area: r.area,
        severity: r.severity,
        route: r.route,
        count: 0,
        items: 0,
        first: r.at,
        last: r.at,
        keys: new Set<string>(),
      };
      g.count += r.count;
      if (r.itemKey) g.keys.add(r.itemKey);
      g.items = g.keys.size;
      if (r.at < g.first) g.first = r.at;
      if (r.at > g.last) g.last = r.at;
      groups.set(k, g);
    }
    return [...groups.values()].map(({ keys: _k, ...a }) => a).sort((a, b) => b.count - a.count);
  }

  async deleteExpired(now: Date): Promise<number> {
    this.calls.push('deleteExpired');
    const before = this.rows.length;
    const keep = this.rows.filter((r) => r.at.getTime() + LESSON_TTL_DAYS * DAY_MS > now.getTime());
    this.rows.splice(0, this.rows.length, ...keep);
    return before - keep.length;
  }

  async proposals(app: string): Promise<LessonProposal[]> {
    this.calls.push('proposals');
    return this.list
      .filter((p) => p.app === app)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((p) => ({ ...p }));
  }

  async addProposal(i: { app: string; id: string; prNumber: number; at: Date }): Promise<boolean> {
    this.calls.push('addProposal');
    if (this.list.some((p) => p.app === i.app && p.id === i.id)) return false;
    this.list.push({ app: i.app, id: i.id, prNumber: i.prNumber, state: 'open', createdAt: i.at });
    return true;
  }

  async closeProposal(i: { app: string; id: string; state: 'declined' | 'merged' }): Promise<void> {
    this.calls.push('closeProposal');
    const p = this.list.find((x) => x.app === i.app && x.id === i.id && x.state === 'open');
    if (p) p.state = i.state;
  }
}
