// Remote MCP door P6: `factory config` shows the public listener's switches (`policy.spec.remoteMcp`),
// from the `config` view's optional `remoteMcp {text, write}`; an older service (no field) prints no line.
import { ConfigViewSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderConfig } from './render.js';
import { configView } from './testing/fixtures.js';

describe('factory config: the remote mcp line', () => {
  it('both off (the default)', () => {
    const c = configView({ remoteMcp: { text: false, write: false } });
    expect(ConfigViewSchema.safeParse(c).success).toBe(true);
    expect(renderConfig(c).split('\n')).toContain('remote mcp     text off, write off (remoteMcp)');
  });

  it('each switch as the policy sets it', () => {
    const c = configView({ remoteMcp: { text: true, write: false } });
    expect(renderConfig(c).split('\n')).toContain('remote mcp     text on, write off (remoteMcp)');
    const w = configView({ remoteMcp: { text: false, write: true } });
    expect(renderConfig(w).split('\n')).toContain('remote mcp     text off, write on (remoteMcp)');
  });

  it('an older service: no line', () => {
    expect(renderConfig(configView())).not.toContain('remote mcp');
  });
});
