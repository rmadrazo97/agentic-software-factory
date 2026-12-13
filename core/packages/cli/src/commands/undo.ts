// `factory undo <key>` and `factory undo --to <commit>` (V1 plan, item 7). The service works out with git
// what goes away and makes the request; this prints it and goes on to accept, so a person at a terminal
// asks once. Nothing runs before that accept (the typed key), and the pull request that comes out of it
// still waits for an approval on GitHub.
import type { ApiClient, UndoInput } from '@asf/api';
import { resolveApp } from '../app.js';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { renderUndo, undoCommandOf } from '../render-undo.js';
import { acceptShownUndo, askUndo, itemStatus, typedKeyRefusal } from './accept.js';

async function undoInput(
  deps: CliDeps,
  client: ApiClient,
  key: string | undefined,
  o: { app?: string; to?: string },
): Promise<UndoInput> {
  if (key !== undefined) {
    if (o.to !== undefined || o.app !== undefined) throw new CliError('undo takes a key, or --to <commit>, not both');
    return { key };
  }
  if (o.to === undefined) throw new CliError('undo needs a key, or --to <commit> to go back to a version');
  return { app: await resolveApp(deps, client, o.app), to: o.to };
}

export async function undoCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string | undefined,
  o: { app?: string; to?: string; json?: boolean },
): Promise<ExitCode> {
  const input = await undoInput(deps, client, key, o);
  const r = await askUndo(client, input);
  deps.io.out(o.json ? JSON.stringify(r, null, 2) : renderUndo(r));
  if (r.state === 'depends') return EXIT.refused;
  if (r.state === 'nothing' || o.json) return EXIT.ok;

  deps.io.out('');
  // An agent's shell or a pipe: the request waits for a person (inv-13's typed key), who gets these
  // lists again: the same command answers the request that waits.
  if (typedKeyRefusal(deps)) {
    deps.io.out(`Nothing starts until you accept it in your own terminal: ${undoCommandOf(input)}`);
    return EXIT.ok;
  }
  return acceptShownUndo(deps, client, input, r, await itemStatus(client, r.key));
}
