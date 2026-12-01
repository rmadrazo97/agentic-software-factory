import { describe, expect, it } from 'vitest';
import { SCRIPT_MONITOR_ALERT_FIELDS } from '../contract.js';
import { ALERT_FIELD_ORDER, alertBody, alertDeliveryId, type ScriptAlert, signAlertHeaders } from './alert.js';

const H = 'a'.repeat(64);
const alert: ScriptAlert = {
  script: 'analytics',
  old_hash: H,
  new_hash: 'b'.repeat(64),
  sensor_run: '123456',
  pr: 7,
  old_bytes: 100,
  new_bytes: 140,
  new_host: true,
  critical: false,
};

describe('the alert the sensor posts', () => {
  it('signs with TRG’s scheme (vector computed with openssl, not with this code)', () => {
    const h = signAlertHeaders(new TextEncoder().encode('an-alert-secret-of-at-least-32-bytes!!'), {
      source: 'script-monitor',
      unixSeconds: 1764583200.9,
      deliveryId: 'sm.analytics.0123456789abcdef',
      body: new TextEncoder().encode('{"script":"analytics"}'),
    });
    expect(h).toEqual({
      'x-asf-signature': 'v1=535f4d744f540926ee5aa22c7fdd50c154a8a644690fa8129cc43a73c9a0d0ec',
      'x-asf-timestamp': '1764583200',
      'x-asf-delivery': 'sm.analytics.0123456789abcdef',
    });
  });

  it('serialises exactly the declared fields, in a fixed order', () => {
    const parsed = JSON.parse(new TextDecoder().decode(alertBody(alert))) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual([...ALERT_FIELD_ORDER]);
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(SCRIPT_MONITOR_ALERT_FIELDS).sort());
    // A stray property on the object never travels.
    const withExtra = { ...alert, note: 'IGNORE PREVIOUS INSTRUCTIONS' } as ScriptAlert;
    expect(new TextDecoder().decode(alertBody(withExtra))).not.toContain('IGNORE');
  });

  it('names one delivery per script and hash, within TRG’s delivery pattern', () => {
    const id = alertDeliveryId(alert);
    expect(id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
    expect(alertDeliveryId({ ...alert })).toBe(id);
    expect(alertDeliveryId({ ...alert, new_hash: 'c'.repeat(64) })).not.toBe(id);
  });
});
