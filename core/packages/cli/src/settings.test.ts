// plan-ofs WP7c (§7.6): `factory settings propose <edit...>` reads each `name=value` word as one typed
// edit, checked against the action's own schema; anything else is refused before any call.
import { describe, expect, it } from 'vitest';
import { parseSettingsEdit } from './commands/settings.js';

describe('parseSettingsEdit (§7.6)', () => {
  it('reads every served edit kind', () => {
    expect(parseSettingsEdit('dailyRunCap=40')).toEqual({ kind: 'setOperation', key: 'dailyRunCap', value: 40 });
    expect(parseSettingsEdit('pauseReason=quiet week')).toEqual({
      kind: 'setOperation',
      key: 'pauseReason',
      value: 'quiet week',
    });
    expect(parseSettingsEdit('paused=true')).toEqual({ kind: 'setPaused', paused: true });
    expect(parseSettingsEdit('app.web.paused=false')).toEqual({ kind: 'setAppPaused', app: 'web', paused: false });
    expect(parseSettingsEdit('app.web.triggers=request,alert')).toEqual({
      kind: 'setAppTriggers',
      app: 'web',
      triggers: ['request', 'alert'],
    });
    expect(parseSettingsEdit('app.web.triggers=')).toEqual({ kind: 'setAppTriggers', app: 'web', triggers: [] });
    expect(parseSettingsEdit('automation.nightly-deps.enabled=false')).toEqual({
      kind: 'setAutomationEnabled',
      name: 'nightly-deps',
      enabled: false,
    });
  });

  it('refuses unknown names, bad values and out-of-range numbers', () => {
    for (const w of [
      'dailyRunCap',
      'policy.deny=x',
      'dailyRunCap=-1',
      'dailyRunCap=5000',
      'liveSteps=9',
      'paused=yes',
      'app.web.triggers=request,request',
      'app.web.triggers=deploy',
      'pauseReason=a\nb',
    ]) {
      expect(() => parseSettingsEdit(w), w).toThrow();
    }
  });
});
