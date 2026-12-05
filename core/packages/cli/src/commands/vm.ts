// AU-7 (plan-autonomy §3; issue #5): `factory vm toolchain sync`. Reads the apps' declared
// toolchains from the applied configuration (`apps.<app>.toolchains` in factory.yaml, a
// human-merged file) through the optional `vmToolchains` action (served only on the PoC VM), merges them into one VM plan (one Node major, one Rust version, the union of
// apt packages; a disagreement is refused by name) and hands the plan to the start-up script
// (`poc.sh toolchain-sync`), which streams vm/toolchain.sh and the pinned checksum table into the
// VM. Nothing is downloaded on the host. `factory status` then shows wanted against found.
import { type ApiClient, ApiError, DEFAULT_INSTANCE, planVmToolchains, toolchainSyncArgs } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { renderToolchains } from '../render.js';

export async function vmToolchainSyncCommand(
  deps: CliDeps,
  client: ApiClient,
  o: { dryRun?: boolean },
): Promise<ExitCode> {
  const view = await client.vmToolchains?.({}).catch((e: unknown) => {
    if (e instanceof ApiError && e.code === 'not-found') return undefined;
    throw e;
  });
  if (!view) throw new CliError('the service does not run on the PoC VM: nothing to sync', EXIT.refused);
  if (view.appliedCommit === null) throw new CliError('no applied configuration: nothing to sync', EXIT.refused);
  const p = planVmToolchains(view.apps);
  if (!p.ok) {
    for (const problem of p.problems) deps.io.err(`  ${problem}`);
    throw new CliError('the apps’ toolchains disagree: nothing was installed', EXIT.refused);
  }
  for (const a of view.apps) deps.io.out(`${a.name.padEnd(16)} ${renderToolchains(a.toolchains)}`);
  const { plan } = p;
  deps.io.out(
    `VM plan: node ${plan.node}${plan.rust ? `, rust ${plan.rust}` : ''}${plan.rustComponents.length ? ` (${plan.rustComponents.join(', ')})` : ''}${plan.packages.length ? `, packages ${plan.packages.join(' ')}` : ''}`,
  );
  if (o.dryRun) {
    deps.io.out('Dry run: nothing was installed.');
    return EXIT.ok;
  }
  const script = await deps.upScriptPath();
  if (!script) throw new CliError('the start-up script (scripts/poc.sh) was not found: run scripts/poc-setup.sh');
  // AU-11: a named instance is passed to the script, which then syncs that instance's VM.
  const named = deps.instance !== undefined && deps.instance !== DEFAULT_INSTANCE;
  const code = await deps.runScript(script, [
    ...(named ? ['--instance', deps.instance as string] : []),
    'toolchain-sync',
    ...toolchainSyncArgs(plan),
  ]);
  if (code !== 0) throw new CliError(`toolchain sync failed (exit ${code}): nothing past the failing step changed`);
  deps.io.out('Synced. `factory status` shows the toolchains the VM holds.');
  return EXIT.ok;
}
