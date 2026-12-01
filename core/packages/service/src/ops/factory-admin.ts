// The `factory-admin` binary (plan-v0.8 3.1): `/usr/local/bin/factory-admin` in the service image
// runs `node …/service/dist/ops/factory-admin.js "$@"`. Host-only, not a door: nothing here listens.
// It loads `service.yaml`, opens the store and the two v0.8 seams, then hands the command line to
// `runAdmin` (admin.ts's one command table).
//
// The adapters come from wiring (the only file that may import one): `wiring.adminAdapters(config)`
// when wiring exports it (request V8-11 §1, V8-14), else the fail-closed placeholders: every tracker
// and dump-store call refuses `unavailable`, so nothing is exported, dumped or restored by accident.
import { existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Store } from '@asf/api';
import type { DumpStore, Tracker } from '@asf/seams';
import { systemClock } from '@asf/seams';
import { openStore } from '@asf/store';
import { ADMIN_EXIT, type AdminDeps, type AdminExit, type AdminIo, runAdmin } from '../admin.js';
import { defaultServiceConfigPath, loadServiceConfig } from '../config.js';
import type { ServiceConfig } from '../context.js';
import { notWiredLaunchParts } from '../launch-context.js';
import * as wiring from '../wiring.js';

/** The image's config path (compose.yaml mounts the config folder at `/etc/asf`). */
export const IMAGE_CONFIG_PATH = '/etc/asf/service.yaml';
/** The wiring export the binary looks for (request V8-11 §1). */
export const ADMIN_ADAPTERS_EXPORT = 'adminAdapters';

import type { DepWatchAppReport } from '../watch/watch.js';

export type AdminAdapters = (config: ServiceConfig) => Promise<{
  tracker?: Tracker;
  dumpStore?: DumpStore;
  /** v0.8 agentic defence (VS-6): `factory-admin depwatch`'s run over the opened store; absent: off. */
  depWatchWith?: (store: Store, o: { apps?: readonly string[] }) => Promise<DepWatchAppReport[]>;
}>;

export interface AdminMainOptions {
  io?: AdminIo;
  loadConfig?: (path: string) => Promise<ServiceConfig>;
  openStore?: (url: string) => Promise<Store>;
  adapters?: AdminAdapters;
  configPath?: string;
}

const stdIo: AdminIo = {
  out: (l) => process.stdout.write(`${l}\n`),
  err: (l) => process.stderr.write(`${l}\n`),
};

/** Wiring's `adminAdapters` when it exports one; else none (the placeholders apply). */
export function wiredAdminAdapters(mod: Record<string, unknown> = wiring as Record<string, unknown>): AdminAdapters {
  const f = mod[ADMIN_ADAPTERS_EXPORT];
  return typeof f === 'function' ? (f as AdminAdapters) : async () => ({});
}

/** `factory-admin [--config <path>] <command> [args]`; never throws. */
export async function adminMain(argv: readonly string[], o: AdminMainOptions = {}): Promise<AdminExit> {
  const io = o.io ?? stdIo;
  let args = [...argv];
  let configPath = o.configPath ?? (existsSync(IMAGE_CONFIG_PATH) ? IMAGE_CONFIG_PATH : defaultServiceConfigPath());
  if (args[0] === '--config') {
    if (!args[1]) {
      io.err('usage: factory-admin [--config <path>] <command> [args]');
      return ADMIN_EXIT.usage;
    }
    configPath = args[1];
    args = args.slice(2);
  }
  const name = args[0];
  if (name === undefined || name === 'help' || name === '--help') {
    // Usage needs no config, store or adapter.
    return runAdmin(args, { io } as AdminDeps);
  }
  let config: ServiceConfig;
  try {
    config = await (o.loadConfig ?? ((p: string) => loadServiceConfig(p)))(configPath);
  } catch {
    io.err('factory-admin: service.yaml could not be loaded');
    return ADMIN_EXIT.failed;
  }
  let store: Store;
  try {
    store = await (o.openStore ?? ((url: string) => openStore({ databaseUrl: url })))(config.postgres.url);
  } catch {
    io.err('factory-admin: the store could not be opened');
    return ADMIN_EXIT.failed;
  }
  try {
    const placeholders = notWiredLaunchParts();
    let wired: Awaited<ReturnType<AdminAdapters>> = {};
    try {
      wired = await (o.adapters ?? wiredAdminAdapters())(config);
    } catch {
      io.err('factory-admin: the adapters could not be wired');
      return ADMIN_EXIT.failed;
    }
    return await runAdmin(args, {
      store,
      config,
      tracker: wired.tracker ?? placeholders.tracker,
      dumpStore: wired.dumpStore ?? placeholders.dumpStore,
      clock: systemClock,
      io,
      ...(wired.depWatchWith ? { depWatch: (w) => wired.depWatchWith?.(store, w) ?? Promise.resolve([]) } : {}),
    });
  } finally {
    await store.close().catch(() => undefined);
  }
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  void adminMain(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
