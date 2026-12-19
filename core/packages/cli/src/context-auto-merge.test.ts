// Context auto-merge: `factory config` shows who merges the curator's context pull requests, from
// the `config` view's optional `context {autoMerge}`; an older service (no field) prints no line.
import { ConfigViewSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderConfig } from './render.js';
import { configView } from './testing/fixtures.js';

describe('factory config: the context merge line', () => {
  it('off: a person', () => {
    const c = configView({ context: { autoMerge: false } });
    expect(ConfigViewSchema.safeParse(c).success).toBe(true);
    expect(renderConfig(c).split('\n')).toContain('context merge  a person');
  });

  it('on: the factory, under its guards', () => {
    const c = configView({ context: { autoMerge: true } });
    expect(renderConfig(c).split('\n')).toContain(
      'context merge  the factory, when every guard holds (context.autoMerge)',
    );
  });

  it('an older service: no line', () => {
    expect(renderConfig(configView())).not.toContain('context merge');
  });
});
