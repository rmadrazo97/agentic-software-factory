// Short memory as the context browser shows it: a build or fix step's stored report (`keepReport`),
// rendered by the service from the stored JSON, masked again as the step's own input is. Only the
// outcome, the cause, the summary and the test commands: no other field of what was stored.
import { type AppStepReportText, isUnsafeForTerminal, type Mask } from '@asf/api';
import { maskPlain } from '../run/untrusted-text.js';

/** One report with its display path. */
export interface ShortFile {
  report: AppStepReportText;
  /** `<KEY>/<kind>-<seq>.md`; `<KEY> (run <8 hex>)/…` for an older run whose names would be the same. */
  path: string;
}

/**
 * Display paths for `reports` (newest first). A run whose names a newer run of the same key already
 * holds takes `<KEY> (run <8 hex>)/` for all of its reports, so one run's reports stay in one folder.
 */
export function shortFiles(reports: readonly AppStepReportText[]): ShortFile[] {
  const nameOf = (r: AppStepReportText) => `${r.kind}-${r.seq}.md`;
  const byRun = new Map<string, AppStepReportText[]>();
  for (const r of reports) byRun.set(r.runId, [...(byRun.get(r.runId) ?? []), r]);
  const used = new Set<string>();
  const folderOf = new Map<string, string>();
  // Runs in the order of their newest report, which is the list's order.
  for (const [runId, rs] of byRun) {
    const key = (rs[0] as AppStepReportText).key;
    const plainFolder = key;
    const clash = rs.some((r) => used.has(`${plainFolder}/${nameOf(r)}`));
    const folder = clash ? `${key} (run ${runId.replace(/-/gu, '').slice(0, 8)})` : plainFolder;
    folderOf.set(runId, folder);
    for (const r of rs) used.add(`${folder}/${nameOf(r)}`);
  }
  return reports.map((report) => ({ report, path: `${folderOf.get(report.runId)}/${nameOf(report)}` }));
}

/** A stored report's text, masked, without the characters nobody sees: as `short-memory.ts`'s `plain`. */
function plainWith(mask: Mask): (text: string) => string {
  return (text) =>
    mask([...maskPlain(text)].filter((ch) => !isUnsafeForTerminal(ch.codePointAt(0) ?? 0)).join('')).trim();
}

/**
 * The Markdown a person reads for one report. A body that is not the stored JSON reads as one line
 * saying so: nothing of it is shown.
 */
export function renderReport(kind: string, body: string, mask: Mask): string {
  const plain = plainWith(mask);
  const title = kind === 'fix' ? '# Fix report' : kind === 'build' ? '# Build report' : '# Step report';
  let r: { summary?: unknown; testsRun?: unknown; outcome?: unknown; cause?: unknown };
  try {
    r = JSON.parse(body) as typeof r;
  } catch {
    return `${title}\n\n(This report could not be read.)\n`;
  }
  if (r === null || typeof r !== 'object') return `${title}\n\n(This report could not be read.)\n`;
  const word = (v: unknown) => (typeof v === 'string' && /^[a-z-]{1,40}$/u.test(v) ? v : null);
  const lines = [title, ''];
  const outcome = word(r.outcome);
  if (outcome !== null) lines.push(`Outcome: ${outcome}`);
  const cause = word(r.cause);
  if (cause !== null) lines.push(`Cause: ${cause}`);
  if (outcome !== null || cause !== null) lines.push('');
  const summary = typeof r.summary === 'string' ? plain(r.summary) : '';
  lines.push(summary === '' ? '(no summary)' : summary, '');
  const tests = Array.isArray(r.testsRun) ? r.testsRun : [];
  if (tests.length > 0) {
    lines.push('## Tests', '');
    for (const t of tests as { command?: unknown; passed?: unknown }[]) {
      const command = typeof t?.command === 'string' ? plain(t.command).replace(/\s+/gu, ' ') : '';
      lines.push(
        `- ${command === '' ? '(no command)' : `\`${command.replace(/`/gu, "'")}\``}: ${t?.passed === true ? 'passed' : 'failed'}`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}
