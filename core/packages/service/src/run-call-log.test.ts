// Issue #12: the service side of the MCP door's run-call hook. The step inputs name the step that
// holds a token (memory only, until the step ends); `mcp.run_call` lines are windowed per step,
// tool and code like `door.auth`, and a call no step holds is a `door.auth` count, never a line.
import type { BuildInput, McpRunCall, Store } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { ServiceLogger } from './context.js';
import { StepInputs } from './run/step-inputs.js';
import { createRunCallLog, RUN_CALL_EVENT } from './run-call-log.js';

const input: BuildInput = {
  kind: 'build',
  key: 'ASF-1',
  app: 'web',
  brief: { title: 't', intent: 'i', acceptance: ['a'] },
};

type Line = { level: string; event: string; fields: unknown };

function rig() {
  const lines: Line[] = [];
  const at = (level: string) => (event: string, fields?: unknown) => lines.push({ level, event, fields });
  const log: ServiceLogger = { info: at('info'), warn: at('warn'), error: at('error') };
  let noStep = 0;
  const calls = createRunCallLog(log, () => (noStep += 1), { timer: false });
  return { lines, calls, noStep: () => noStep };
}

const refused = (stepId: string | null, code = 'not-found'): McpRunCall => ({
  tool: 'read',
  outcome: 'refused',
  code,
  stepId,
});
const ok = (stepId: string, tool = 'sh'): McpRunCall => ({ tool, outcome: 'ok', code: null, stepId });

describe('issue #12: the run-call log', () => {
  it('StepInputs names the holding step until it is dropped', () => {
    const inputs = new StepInputs(() => ({}) as Store);
    expect(inputs.stepIdFor('h1')).toBeNull();
    inputs.hold('h1', input, 'step-1');
    inputs.hold('h2', input);
    expect(inputs.stepIdFor('h1')).toBe('step-1');
    expect(inputs.stepIdFor('h2')).toBeNull();
    inputs.drop('h1');
    expect(inputs.stepIdFor('h1')).toBeNull();
  });

  it('a call no step holds writes no line: it is a door.auth count', () => {
    const r = rig();
    for (let n = 0; n < 1000; n += 1) r.calls.record(refused(null, 'not-running'));
    r.calls.flush();
    r.calls.stop();
    expect(r.lines).toEqual([]);
    expect(r.noStep()).toBe(1000);
  });

  it('refusals: the first of a quiet window at once, the rest summed per step, tool and code', () => {
    const r = rig();
    for (let n = 0; n < 50; n += 1) r.calls.record(refused('s1'));
    r.calls.record(refused('s1', 'bad-path'));
    r.calls.record(refused('s2'));
    expect(r.lines).toEqual([
      {
        level: 'warn',
        event: RUN_CALL_EVENT,
        fields: { tool: 'read', outcome: 'refused', code: 'not-found', stepId: 's1', count: 1 },
      },
      {
        level: 'warn',
        event: RUN_CALL_EVENT,
        fields: { tool: 'read', outcome: 'refused', code: 'bad-path', stepId: 's1', count: 1 },
      },
      {
        level: 'warn',
        event: RUN_CALL_EVENT,
        fields: { tool: 'read', outcome: 'refused', code: 'not-found', stepId: 's2', count: 1 },
      },
    ]);
    r.lines.length = 0;
    r.calls.flush();
    expect(r.lines).toEqual([
      {
        level: 'warn',
        event: RUN_CALL_EVENT,
        fields: { tool: 'read', outcome: 'refused', code: 'not-found', stepId: 's1', count: 49 },
      },
    ]);
    // That window had a line already: the next refusal is summed, and written at the next window.
    r.lines.length = 0;
    r.calls.record(refused('s1'));
    expect(r.lines).toEqual([]);
    r.calls.flush();
    expect(r.lines).toHaveLength(1);
    // A quiet window later, the first refusal is a line at once again.
    r.lines.length = 0;
    r.calls.flush();
    r.calls.record(refused('s1'));
    expect(r.lines).toHaveLength(1);
  });

  it('answered calls are only summed: one info line per step and tool per window', () => {
    const r = rig();
    for (let n = 0; n < 30; n += 1) r.calls.record(ok('s1'));
    r.calls.record(ok('s1', 'write'));
    expect(r.lines).toEqual([]);
    r.calls.flush();
    expect(r.lines).toEqual([
      {
        level: 'info',
        event: RUN_CALL_EVENT,
        fields: { tool: 'sh', outcome: 'ok', code: null, stepId: 's1', count: 30 },
      },
      {
        level: 'info',
        event: RUN_CALL_EVENT,
        fields: { tool: 'write', outcome: 'ok', code: null, stepId: 's1', count: 1 },
      },
    ]);
    r.lines.length = 0;
    r.calls.flush();
    expect(r.lines).toEqual([]);
  });

  it('stop writes what is held, once', () => {
    const r = rig();
    r.calls.record(ok('s1'));
    r.calls.record(refused('s1'));
    r.calls.record(refused('s1'));
    r.lines.length = 0;
    r.calls.stop();
    r.calls.stop();
    expect(r.lines.map((l) => [l.level, (l.fields as { count: number }).count])).toEqual([
      ['info', 1],
      ['warn', 1],
    ]);
  });
});
