// GH-115 part 1: `factory status` prints the effective decision doors on one line, and
// `factory config` shows them with their origin (default or policy). An older service's answer,
// without the field, still parses and prints no line.
import { ACTIONS, ConfigViewSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderConfig, renderFactoryStatus } from './render.js';
import { configView, factoryStatus } from './testing/fixtures.js';

describe('factory status: the Decision doors line', () => {
  it('the default doors', () => {
    const out = renderFactoryStatus(factoryStatus({ decisionDoors: ['cli', 'console'] }));
    expect(out.split('\n')).toContain('Decision doors: cli, console');
  });

  it('a policy that turns mcp on', () => {
    const out = renderFactoryStatus(factoryStatus({ decisionDoors: ['cli', 'console', 'mcp'] }));
    expect(out.split('\n')).toContain('Decision doors: cli, console, mcp');
  });

  it('an older service: no field, no line, and the answer still parses', () => {
    const s = factoryStatus();
    expect(renderFactoryStatus(s)).not.toContain('Decision doors');
    expect(ACTIONS.status.output.safeParse(s).success).toBe(true);
  });

  it('the status schema refuses an unknown door name', () => {
    const s = { ...factoryStatus(), decisionDoors: ['cli', 'web'] };
    expect(ACTIONS.status.output.safeParse(s).success).toBe(false);
  });
});

describe('factory config: the decision doors with their origin', () => {
  it('default', () => {
    const c = configView({ decisionDoors: { doors: ['cli', 'console'], origin: 'default' } });
    expect(ConfigViewSchema.safeParse(c).success).toBe(true);
    expect(renderConfig(c).split('\n')).toContain('decision doors cli, console (default)');
  });

  it('policy', () => {
    const c = configView({ decisionDoors: { doors: ['cli', 'console', 'mcp'], origin: 'policy' } });
    expect(renderConfig(c).split('\n')).toContain('decision doors cli, console, mcp (policy)');
  });

  it('an older service: no line', () => {
    expect(renderConfig(configView())).not.toContain('decision doors');
  });
});
