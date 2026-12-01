// The watch's findings (plan-v0.8-security §4, §5 VS-4; inv-87, inv-88): an advisory source's hits
// become one `security-update` wake-up per package version, from fixed fields only. Pure.
// - Dedupe: every hit on one row (`depKey`) folds into one finding; its own IDs and aliases are its
//   aliases, so the same advisory under another ID adds nothing new.
// - Fixed fields only: ecosystem, package and version (shape-checked by the schema), advisory IDs
//   (`ADVISORY_ID_RE`), severity, the one reviewed fixed version or null, `MAL-`, publish time.
// - `MAL-` (call 7): `critical`, malicious, no fixed version.
// - Fixed version (review A5): each vulnerability (hits linked by a shared ID) offers the lowest
//   reviewed fixed version above current (the first reviewed one in the hit's list: adapters list
//   fixed versions ascending). A row is offered one only when every vulnerability on it offers the
//   same one; otherwise, or with none, null (no exception: the run proposes a mitigation or stops).
import {
  ADVISORY_ALIASES_MAX,
  ADVISORY_ID_RE,
  type AdvisorySeverity,
  CVE_ID_RE,
  depKey,
  GHSA_ID_RE,
  isMaliciousId,
  type SreWakeup,
  SreWakeupSchema,
} from '@asf/api';
import type { AdvisoryHit, DepRow } from '@asf/seams';

export type WatchFinding = Extract<SreWakeup, { kind: 'security-update' }> & {
  /** The earliest publish time the hits gave (the item's `dep_published_at`). */
  readonly publishedAt: Date | null;
};

const SEVERITY_RANK: Readonly<Record<AdvisorySeverity, number>> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  unknown: 0,
};

function rowKey(r: Pick<DepRow, 'ecosystem' | 'name' | 'version'>): string {
  return `${r.ecosystem}\0${r.name}\0${r.version}`;
}

/** GHSA first, then CVE, then the rest; each group sorted. */
function idOrder(a: string, b: string): number {
  const g = (x: string) => (GHSA_ID_RE.test(x) ? 0 : CVE_ID_RE.test(x) ? 1 : 2);
  return g(a) - g(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** The one reviewed fixed version every vulnerability on the row agrees on, or null. */
function agreedFix(hits: readonly AdvisoryHit[]): string | null {
  // Vulnerabilities: hits linked by any shared ID (an advisory and its aliases are one).
  const groups: { ids: Set<string>; fixes: Set<string> }[] = [];
  for (const h of hits) {
    const ids = new Set([h.id, ...h.aliases]);
    const first = h.fixed.find((f) => f.reviewed)?.version;
    const linked = groups.filter((g) => [...ids].some((id) => g.ids.has(id)));
    const merged = { ids, fixes: new Set(first === undefined ? [] : [first]) };
    for (const g of linked) {
      for (const id of g.ids) merged.ids.add(id);
      for (const f of g.fixes) merged.fixes.add(f);
      groups.splice(groups.indexOf(g), 1);
    }
    groups.push(merged);
  }
  let agreed: string | null = null;
  for (const g of groups) {
    if (g.fixes.size !== 1) return null;
    const v = [...g.fixes][0] as string;
    if (agreed !== null && agreed !== v) return null;
    agreed = v;
  }
  return agreed;
}

/**
 * One finding per row that has hits, for rows the watch sent (`sent`; a hit on any other row is
 * dropped). Most urgent first: `MAL-`, then by severity. A finding that fails the wake-up schema is
 * dropped and counted in `refused` (it can only come from an adapter off its contract).
 */
export function findingsOf(
  app: string,
  hits: readonly AdvisoryHit[],
  sent: readonly DepRow[],
): { findings: WatchFinding[]; refused: number } {
  const allowed = new Map(sent.map((r) => [rowKey(r), r]));
  const byRow = new Map<string, AdvisoryHit[]>();
  for (const h of hits) {
    const k = rowKey(h.row);
    if (!allowed.has(k)) continue;
    byRow.set(k, [...(byRow.get(k) ?? []), h]);
  }
  const findings: WatchFinding[] = [];
  let refused = 0;
  for (const [k, list] of byRow) {
    const row = allowed.get(k) as DepRow;
    const ids = new Set<string>();
    for (const h of list) for (const id of [h.id, ...h.aliases]) if (ADVISORY_ID_RE.test(id)) ids.add(id);
    const malicious = list.some((h) => h.malicious) || [...ids].some(isMaliciousId);
    const own = list.map((h) => h.id).filter((id) => ADVISORY_ID_RE.test(id));
    const advisory = malicious
      ? ([...ids].filter(isMaliciousId).sort()[0] as string)
      : ([...own].sort(idOrder)[0] as string | undefined);
    if (advisory === undefined) {
      refused += 1;
      continue;
    }
    const aliases = [...ids].filter((id) => id !== advisory).sort(idOrder);
    const severity: AdvisorySeverity = malicious
      ? 'critical'
      : list.reduce<AdvisorySeverity>(
          (m, h) => (SEVERITY_RANK[h.severity] > SEVERITY_RANK[m] ? h.severity : m),
          'unknown',
        );
    const times = list.map((h) => h.published.getTime()).filter((t) => Number.isFinite(t));
    const wake = {
      kind: 'security-update' as const,
      app,
      dedupKey: depKey(row.ecosystem, row.name, row.version),
      alertNumber: null,
      ghsaId: [advisory, ...aliases].find((id) => GHSA_ID_RE.test(id)) ?? null,
      cveId: [advisory, ...aliases].find((id) => CVE_ID_RE.test(id)) ?? null,
      severity,
      ecosystem: row.ecosystem,
      package: row.name,
      version: row.version,
      advisory,
      aliases: aliases.slice(0, ADVISORY_ALIASES_MAX),
      fixed: malicious ? null : agreedFix(list),
      malicious,
      source: 'osv' as const,
    };
    const parsed = SreWakeupSchema.safeParse(wake);
    if (!parsed.success || parsed.data.kind !== 'security-update') {
      refused += 1;
      continue;
    }
    findings.push({ ...parsed.data, publishedAt: times.length ? new Date(Math.min(...times)) : null });
  }
  findings.sort(
    (a, b) =>
      Number(b.malicious === true) - Number(a.malicious === true) ||
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      (a.dedupKey < b.dedupKey ? -1 : a.dedupKey > b.dedupKey ? 1 : 0),
  );
  return { findings, refused };
}

/** The wake-up a finding is logged and opened as (without the watch's own `publishedAt`). */
export function wakeupOf(f: WatchFinding): SreWakeup {
  const { publishedAt: _p, ...w } = f;
  return w;
}
