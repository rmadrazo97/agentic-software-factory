// Issue #12: the service side of the MCP door's run-call hook. The step inputs name the step that
// holds a token (memory only, until the step ends), and `mcp.run_call` carries the fixed fields only.
import type { BuildInput, Store } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { ServiceLogger } from './context.js';
import { logRunCall } from './main.js';
import { StepInputs } from './run/step-inputs.js';

const input: BuildInput = {
  kind: 'build',
  key: 'ASF-1',
  app: 'web',
  brief: { title: 't', intent: 'i', acceptance: ['a'] },
};

function recordingLog(): { log: ServiceLogger; lines: { level: string; event: string; fields: unknown }[] } {
  const lines: { level: string; event: string; fields: unknown }[] = [];
  const at = (level: string) => (event: string, fields?: unknown) => lines.push({ level, event, fields });
  return { log: { info: at('info'), warn: at('warn'), error: at('error') }, lines };
}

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

  it('mcp.run_call: info when answered, warn when refused or failed, fixed fields only', () => {
    const { log, lines } = recordingLog();
    logRunCall(log, { tool: 'sh', outcome: 'ok', code: null, stepId: 'step-1' });
    logRunCall(log, { tool: 'get_step_input', outcome: 'refused', code: 'not-running', stepId: null });
    logRunCall(log, { tool: 'get_step_input', outcome: 'error', code: 'conflict', stepId: 'step-2' });
    expect(lines).toEqual([
      { level: 'info', event: 'mcp.run_call', fields: { tool: 'sh', outcome: 'ok', code: null, stepId: 'step-1' } },
      {
        level: 'warn',
        event: 'mcp.run_call',
        fields: { tool: 'get_step_input', outcome: 'refused', code: 'not-running', stepId: null },
      },
      {
        level: 'warn',
        event: 'mcp.run_call',
        fields: { tool: 'get_step_input', outcome: 'error', code: 'conflict', stepId: 'step-2' },
      },
    ]);
  });
});
