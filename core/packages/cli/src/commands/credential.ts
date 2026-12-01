// `factory credential check` (plan-v0.7 3.1): reads the model key's file on this host, as the lease
// writer does, and prints only a pass or the refusal. Local, like `validate`: no service action and
// no network. The value never leaves this function: no output, error or exit path holds the key or
// a fragment of it (V7-8's acceptance); a refusal is fixed text, a file problem names the path.
import { type KeyRouteName, PrivateFileError, readPrivateFileChecked } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { KEY_CHECKS } from '../key-form.js';
import { line } from '../render.js';
import { modelKeyFile } from '../service-config.js';

/** No key is near this long; a larger file is refused before its bytes are looked at. */
const KEY_FILE_MAX_BYTES = 4096;

export interface CredentialCheckOptions {
  /** The key's file (default: `deploy.modelKey.file` in `service.yaml`). */
  file?: string;
  /** The route whose key form applies (default `anthropic-api`). */
  route?: KeyRouteName;
}

function refused(deps: CliDeps, rule: string, message: string): ExitCode {
  deps.io.out(`credential check: refused (${rule}): ${line(message)}`);
  return EXIT.refused;
}

/**
 * The file's bytes as the key: one trailing newline (as `echo` writes it) is dropped, nothing else
 * is trimmed, so any other whitespace is refused by the form check, as the route refuses it.
 */
function keyOf(bytes: Buffer): string {
  const text = bytes.toString('utf8');
  return text.endsWith('\n') ? text.slice(0, -1) : text;
}

export async function credentialCheckCommand(deps: CliDeps, o: CredentialCheckOptions): Promise<ExitCode> {
  const route = o.route ?? 'anthropic-api';
  const file = o.file ?? (await modelKeyFile(deps.homeDir));
  if (file === null) {
    throw new CliError('no key file named: set deploy.modelKey.file in service.yaml, or pass --file <path>');
  }
  if (!file.startsWith('/')) throw new CliError('--file must be an absolute path');
  let bytes: Buffer;
  try {
    bytes = await readPrivateFileChecked(file, { maxBytes: KEY_FILE_MAX_BYTES });
  } catch (e) {
    if (e instanceof PrivateFileError) return refused(deps, `key-file/${e.problem}`, e.message);
    throw new CliError(`cannot read ${line(file)}`);
  }
  const problem = KEY_CHECKS[route](keyOf(bytes));
  bytes.fill(0);
  if (problem) return refused(deps, problem.rule, problem.message);
  deps.io.out(`credential check: pass (${route}: the API-key form; ${line(file)} is 0600 and yours)`);
  return EXIT.ok;
}
