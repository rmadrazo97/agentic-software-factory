// `factory skills <app>`: the Skills & tools screen on the command line. The skills grouped by source
// (this factory's `.factory/skills/`, then each pinned pack), each with who uses it or why it is not
// loaded, then the tools. Read only: skills and tools change with a pull request to the factory's
// code. `--json` prints the answer as it is. Reads the optional `skills` action; an older service
// that does not serve it says so.
import { type ApiClient, ApiError, type CatalogueSkill, type SkillsCatalogueOutput } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';

const OLDER = 'this factory does not serve skills yet (an older service): update it to see them';

function usedByText(s: CatalogueSkill): string {
  if (s.problem !== null) return `problem: ${s.problem}`;
  const parts: string[] = [];
  if (s.usedBy.stages.length > 0) parts.push(`stages ${s.usedBy.stages.join(', ')}`);
  if (s.usedBy.workers.length > 0) parts.push(`workers ${s.usedBy.workers.join(', ')}`);
  if (s.usedBy.apps.length > 0) parts.push(`apps ${s.usedBy.apps.join(', ')}`);
  if (!s.loaded) return s.source === 'local' ? 'Not loaded: no app lists it' : 'Available, not attached';
  return parts.length > 0 ? parts.join('; ') : 'loaded';
}

export function renderSkills(app: string, v: SkillsCatalogueOutput): string {
  const out: string[] = [];
  const pins = v.pin.map((p) => `${p.pack}@${p.ref.slice(0, 7)}`).join(', ');
  out.push(
    line(`${app}: ${v.skills.length} skills, ${v.tools.length} tools (${v.mode} config${pins ? `; ${pins}` : ''})`),
  );
  const groups: [string, CatalogueSkill[]][] = [
    ['This factory (.factory/skills)', v.skills.filter((s) => s.source === 'local')],
  ];
  for (const pack of [...new Set(v.skills.flatMap((s) => (s.source === 'pack' && s.pack ? [s.pack] : [])))]) {
    groups.push([`Pack ${pack}`, v.skills.filter((s) => s.source === 'pack' && s.pack === pack)]);
  }
  const width = Math.min(32, Math.max(0, ...v.skills.map((s) => s.ref.length)));
  for (const [title, list] of groups) {
    out.push('', line(`${title}: ${list.length}`));
    for (const s of list)
      out.push(line(`  ${s.ref.padEnd(width)}  ${s.kind === 'kit' ? '[kit] ' : ''}${usedByText(s)}`));
  }
  if (v.skillsTruncated) out.push(`Only the first ${v.skills.length} skills are listed.`);
  for (const group of ['run', 'mcp'] as const) {
    const list = v.tools.filter((t) => t.group === group);
    out.push('', group === 'run' ? `In runs: ${list.length}` : `For your agents (MCP): ${list.length}`);
    for (const t of list) {
      const allowed = t.allowed === null ? '' : t.allowed ? ' · allowed' : ' · not allowed by ceilings.tools';
      const who = t.workers.length > 0 ? ` · ${t.workers.join(', ')}` : '';
      out.push(line(`  ${t.name}${who}${allowed}`));
    }
  }
  out.push('', 'Read only: change skills and tools with a pull request to the factory’s code.');
  return out.join('\n');
}

export async function skillsCommand(
  deps: CliDeps,
  client: ApiClient,
  app: string,
  o: { json?: boolean },
): Promise<ExitCode> {
  const call = client.skills;
  if (!call) throw new CliError('this client cannot read the skills');
  let v: SkillsCatalogueOutput;
  try {
    v = await call({ app });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found' && e.message === 'no such action') throw new CliError(OLDER);
    if (e instanceof ApiError && e.code === 'not-found') throw new CliError(`no app ${app} in the applied config`);
    throw e;
  }
  deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderSkills(app, v));
  return EXIT.ok;
}
