// v0.8 agentic defence (plan-v0.8-security §6; VS-6): what the defence scenarios share. The log-watch
// rules file as the client merged it, the alert body the client's tool sends, a spy on every
// proxy start (which plan and which secret names each step got), and the key route the alert
// scenarios run on (decision 69: alert runs never use `seat`; proven on a key route only).
import type { EgressPlan } from '@asf/seams';
import type { World } from './world.js';

export const HOOK_TOKEN = 'e2e-hook-token-0123456789abcdef0123456789abcdef';
export const DASHBOARD = 'https://grafana.example.com/d/login-spike';

/** `.github/log-watch/rules.yaml` at the protected head (person-merged). */
export const RULES_YAML = `rules:
  - id: login-spike
    owner: platform
    dashboard: ${DASHBOARD}
    runbook: |
      Benign when: fewer than 50 in 300 seconds.
      Suspect an attack when: more than 500 in 300 seconds, or severity critical.
`;

/** One alert body: exactly the six fixed fields. */
export function alertBody(
  o: Partial<Record<'rule' | 'severity' | 'alert_id' | 'app', string>> & { count?: number } = {},
) {
  return {
    app: o.app ?? 'my-app',
    rule: o.rule ?? 'login-spike',
    severity: o.severity ?? 'high',
    count: o.count ?? 12,
    window: 300,
    alert_id: o.alert_id ?? `alert-${Math.random().toString(36).slice(2, 10)}`,
  };
}

/** The alert scenarios' factory: the key route, the security pack pinned, `alert` merged, raise allowed. */
export const ALERT_WORLD = {
  route: 'anthropic-api' as const,
  securityPack: true,
  appTriggers: ['request', 'alert'],
  raiseTools: true,
  hookToken: HOOK_TOKEN,
  files: { '.github/log-watch/rules.yaml': RULES_YAML },
};

/** Records each `Proxy.start`: the run, its plan and the secret names it was given (never values). */
export function spyProxy(w: World): { runId: string; plan: EgressPlan; secretNames: string[] }[] {
  const seen: { runId: string; plan: EgressPlan; secretNames: string[] }[] = [];
  const proxy = w.proxy as unknown as { start: (...a: unknown[]) => Promise<unknown> };
  const start = proxy.start.bind(w.proxy);
  proxy.start = async (...a: unknown[]) => {
    const plan = a[0] as EgressPlan;
    seen.push({ runId: plan.runId, plan, secretNames: Object.keys((a[1] as Record<string, string>) ?? {}) });
    return start(...a);
  };
  return seen;
}

/** A fetch that records each page (the webhooks are write-only: nothing is read back). */
export function recordingFetch(sent: { url: string; body: Record<string, unknown> }[]): typeof fetch {
  return (async (url: URL | string, init?: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
    return new Response(null, { status: 200 });
  }) as typeof fetch;
}

/** The two page destinations (decision 62): ours and the client's contact. */
export const PAGES = {
  pages: { ours: { url: 'https://ours.example.com/hook' }, client: { url: 'https://client.example.com/hook' } },
};

/** The watch's deploy block: on (a pinned scanner), OSV opted in, one private prefix. */
export const WATCH_DEPLOY = {
  depWatch: { hourUtc: 0, osv: true, privatePrefixes: ['@acme/'], scannerDigest: `sha256:${'5'.repeat(64)}` },
};
