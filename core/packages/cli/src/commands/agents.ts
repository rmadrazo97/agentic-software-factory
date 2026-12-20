// `factory agents <app>`: the Agents screen on the command line. One line per agent: its kind glyph
// (◆ charter, ◇ composed, ▫ engine), id, status and why, its stages, and its 30-day steps; then the
// runner. `--json` prints the answer as it is. Reads the optional `agents` action; an older service
// that does not serve it says so. Read only: nothing here changes an agent.
import { type AgentsOutput, type ApiClient, ApiError } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';

const OLDER = 'this factory does not serve agents yet (an older service): update it to see its agents';
const GLYPH = { charter: '◆', composed: '◇', engine: '▫' } as const;

export function renderAgents(app: string, v: AgentsOutput): string {
  const out: string[] = [];
  const count = (s: string) => v.agents.filter((a) => a.status === s).length;
  const pins = v.packs.map((p) => `${p.name}@${p.pin.slice(0, 7)}`).join(', ') || 'no pack pinned';
  out.push(
    line(
      `${app}: ${v.agents.length} agents, ${count('active')} active, ${count('off')} off (${v.mode} config; ${pins})`,
    ),
  );
  if (count('unknown') > 0) out.push(line(`${count('unknown')} not reported`));
  for (const p of v.unpinnedPacks) out.push(line(`${p} pack not pinned: its agents are not listed`));
  const width = Math.min(24, Math.max(0, ...v.agents.map((a) => a.id.length)));
  out.push('');
  for (const a of v.agents) {
    const steps = a.stages.reduce<number | null>((n, s) => (s.steps30d === null ? n : (n ?? 0) + s.steps30d), null);
    const live = a.live.length > 0 ? ` · working on ${a.live.map((l) => l.key).join(', ')}` : '';
    out.push(
      line(
        `${GLYPH[a.kind]} ${a.id.padEnd(width)}  ${a.status}: ${a.statusReason} · ${a.stages.map((s) => s.id).join(', ') || '—'}` +
          ` · ${steps === null ? 'steps not counted' : `${steps} steps in 30d`}${live}`,
      ),
    );
    const notAllowed = a.tools.filter((t) => t.allowed === false);
    for (const t of notAllowed)
      out.push(line(`${''.padEnd(width + 2)}  ${t.name} not allowed: ${t.reason ?? 'not reported'}`));
  }
  const r = v.runner;
  out.push('');
  out.push(
    line(
      `runner ${r.harness} ${r.harnessVersion}, ${r.modelTier}${r.modelId ? ` = ${r.modelId}` : ''}, ${r.maxTurns} turns, ${r.timeoutMinutes} min` +
        `${r.route ? `, route ${r.route}` : ''}${r.spendNote ? ` (${r.spendNote})` : ''}`,
    ),
  );
  if (v.agentsTruncated) out.push(`Only the first ${v.agents.length} agents are listed.`);
  out.push('◆ its own charter · ◇ composed from a stage prompt and skills · ▫ no model. Read only.');
  return out.join('\n');
}

export async function agentsCommand(
  deps: CliDeps,
  client: ApiClient,
  app: string,
  o: { json?: boolean },
): Promise<ExitCode> {
  const call = client.agents;
  if (!call) throw new CliError('this client cannot read the agents');
  let v: AgentsOutput;
  try {
    v = await call({ app });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found' && e.message === 'no such action') throw new CliError(OLDER);
    if (e instanceof ApiError && e.code === 'not-found') throw new CliError(`no app ${app} in the applied config`);
    throw e;
  }
  deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderAgents(app, v));
  return EXIT.ok;
}
