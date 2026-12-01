// The job summary: base -> head counts per rule, computed by CI (code health §1 "The job prints
// base -> head counts"; values check 8). Only fixed words, numbers, commit IDs and rule keys that
// passed the adapters' plain-key pattern are printed: no file content, path or tool output.
import type { RatchetFailure, RatchetResult, RatchetRow } from './types.js';

function short(sha: string | null): string {
  return sha ? sha.slice(0, 12) : 'none';
}

function verdictText(r: RatchetRow): string {
  if (r.verdict === 'equal') return 'same';
  if (r.verdict === 'down') return 'lower';
  const word = r.verdict === 'up' ? 'higher' : 'new';
  return r.reportOnly ? `${word} (report only)` : `${word}: fails`;
}

function failureText(f: RatchetFailure): string {
  const parts = [f.code, f.tool, f.rule, f.side].filter((x): x is string => typeof x === 'string');
  return f.detail ? `${parts.join(' · ')}: ${f.detail}` : parts.join(' · ');
}

export function renderSummary(r: RatchetResult): string {
  const lines = [
    `## code-health: ${r.verdict === 'green' ? 'pass' : 'fail'}`,
    '',
    `Merge base \`${short(r.mergeBase)}\` → head \`${short(r.head)}\`.`,
    '',
  ];
  if (r.rows.length === 0) {
    lines.push('No findings on either side.', '');
  } else {
    lines.push('| Tool | Rule | Base | Head | |', '|---|---|---:|---:|---|');
    for (const row of r.rows) {
      lines.push(`| ${row.tool} | \`${row.rule}\` | ${row.base} | ${row.head} | ${verdictText(row)} |`);
    }
    lines.push('');
  }
  if (r.failures.length > 0) {
    lines.push('**Fails:**', ...r.failures.map((f) => `- ${failureText(f)}`), '');
  }
  if (r.notes.length > 0) {
    lines.push('**Report only (does not fail):**', ...r.notes.map((f) => `- ${failureText(f)}`), '');
  }
  return lines.join('\n');
}
