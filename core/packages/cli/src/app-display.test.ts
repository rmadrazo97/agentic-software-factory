// An app's colour and related apps in the CLI: `factory config` prints them under the app (the
// service already gives related apps both ways), and an onboarding estimate shows what the new
// app's entry also gets, so the person accepts it knowingly. An older service's answer, without the
// fields, still parses and prints no line.
import { ConfigViewSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderBrief, renderConfig } from './render.js';
import { briefView, configView } from './testing/fixtures.js';

describe('factory config: the colour and related apps', () => {
  it('prints them under the app', () => {
    const c = configView();
    c.apps = [
      { ...(c.apps[0] as ConfigViewApp), display: { color: 'violet' }, related: ['other'] },
      { ...(c.apps[1] as ConfigViewApp), related: ['my-app'] },
    ];
    expect(ConfigViewSchema.safeParse(c).success).toBe(true);
    const lines = renderConfig(c).split('\n');
    expect(lines).toContain(`  ${''.padEnd(16)} colour: violet  related: other`);
    expect(lines).toContain(`  ${''.padEnd(16)} related: my-app`);
  });

  it('prints the display name first, through the terminal line filter', () => {
    const c = configView();
    c.apps = [
      { ...(c.apps[0] as ConfigViewApp), display: { name: 'Get Rusty', color: 'rose' } },
      { ...(c.apps[1] as ConfigViewApp), display: { name: 'Web Shop' } },
    ];
    expect(ConfigViewSchema.safeParse(c).success).toBe(true);
    const lines = renderConfig(c).split('\n');
    expect(lines).toContain(`  ${''.padEnd(16)} name: Get Rusty  colour: rose`);
    expect(lines).toContain(`  ${''.padEnd(16)} name: Web Shop`);
  });

  it('an older service: no field, no line', () => {
    const out = renderConfig(configView());
    expect(out).not.toContain('colour:');
    expect(out).not.toContain('related:');
    expect(out).not.toContain('name:');
  });
});

describe('an onboarding estimate shows the colour and related apps', () => {
  it('lists them in their own block; none, no block', () => {
    const b = briefView({ route: 'onboard', onboardApp: { display: { color: 'teal' }, related: ['web', 'api'] } });
    const lines = renderBrief('ASF-9', b).split('\n');
    expect(lines).toEqual(
      expect.arrayContaining(['The new app also gets', '  colour: teal', '  related apps: web, api']),
    );
    expect(renderBrief('ASF-9', briefView({ route: 'onboard' }))).not.toContain('The new app also gets');
  });
});

type ConfigViewApp = ReturnType<typeof configView>['apps'][number];
