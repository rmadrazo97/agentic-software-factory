// v0.8 agentic defence (plan-v0.8-security §5 VS-6; TRG, VS-1): the hooks route, bound only when
// `deploy.hooks` names a source and the Postgres trigger store is wired (`ServiceContext.defence`).
// `@asf/webhooks` owns the listener and every check before a wake-up (POST only, 8 KiB, the token
// or signature before parsing, the fixed fields, the 7-day ledger, `tamper.signal` per source and
// hour); `hooksIntakeOptions` gives it the durable ledger, the registry's secrets and the alert
// handler. The cap notice (one per source and hour) is one `alert.capped` row. Off: nothing bound.
import type { CapNotice } from '@asf/api';
import { createHookIntake, listenHooks } from '@asf/webhooks';
import type { ServiceContext } from '../context.js';
import { serviceSecretResolver } from '../credentials/index.js';
import { hooksIntakeOptions, hooksOn } from './hooks.js';

export interface HooksListener {
  /** The bound address (`http://<host>:<port>`). */
  readonly url: string;
  close(): Promise<void>;
}

/** Writes `alert.capped {source, perHour}` (codes only). Never throws. */
async function capNotice(ctx: Pick<ServiceContext, 'store' | 'log'>, n: CapNotice): Promise<void> {
  ctx.log.warn('alert.capped', { source: n.source, perHour: n.perHour });
  await ctx.store
    .appendLog({
      event: 'alert.capped',
      data: { source: n.source, perHour: n.perHour },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor: 'service',
    })
    .catch(() => ctx.log.error('alert.capped_unrecorded', { source: n.source }));
}

/**
 * Binds the hooks route, or null when hooks are off. A bad hooks block, or a missing, short or
 * shared secret, throws (the service refuses to start: fail closed). `port` overrides the block's
 * own (tests bind 0).
 */
export async function startHooks(ctx: ServiceContext, o: { port?: number } = {}): Promise<HooksListener | null> {
  const hooks = ctx.config.deploy?.hooks;
  const triggers = ctx.defence?.triggers;
  if (!hooksOn(hooks) || !triggers) return null;
  const opts = hooksIntakeOptions(ctx, {
    hooks,
    triggers,
    secrets: serviceSecretResolver(ctx.config.deploy),
    onCapNotice: (n) => capNotice(ctx, n),
  });
  if (!opts) return null;
  const intake = await createHookIntake(opts);
  if (!intake) return null;
  const server = await listenHooks(intake, o.port !== undefined ? { port: o.port } : {});
  return { url: `http://${intake.listen.host}:${server.port}`, close: () => server.close() };
}
