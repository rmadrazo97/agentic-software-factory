// Decision 80: the Slack door's status and digest show local mode first (absent in cloud mode).
import { localModeView } from '@asf/api';
import { describe, expect, it } from 'vitest';
import * as t from './templates.js';
import { digestView, factoryStatus, T0 } from './testing/fixtures.js';

describe('decision 80: local mode in the Slack door', () => {
  it('status: the first line, in bold', () => {
    const base = factoryStatus();
    const out = t.factoryStatus({ ...base, health: { ...base.health, localMode: localModeView() } }, new Date(T0));
    expect(out.split('\n')[0]).toMatch(/^\*LOCAL MODE \(seat route; .*open egress: no run proxy.*\)\*$/);
    expect(t.factoryStatus(base, new Date(T0))).not.toContain('LOCAL MODE');
  });

  it('digest: under the heading', () => {
    expect(t.digest(digestView({ localMode: localModeView() })).split('\n')[1]).toMatch(/^\*LOCAL MODE \(seat route/);
    expect(t.digest(digestView())).not.toContain('LOCAL MODE');
  });
});
