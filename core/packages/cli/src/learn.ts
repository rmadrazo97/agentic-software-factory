// AU-17: the rule suggestions under `factory digest` and `factory needs-you`. The service serves
// `learnSuggestions` only while the applied policy says `learn: true`; otherwise (and on any fault,
// or a client without the call) nothing is added, so the output is exactly today's. A suggestion is
// a suggestion: the lines are printed for the owner to add to `.factory/policy.yaml` and merge.
import { type ApiClient, renderSuggestions, terminalClean } from '@asf/api';

/** The suggestions block to append (starts with a blank line), or '' when there is none. */
export async function suggestionsBlock(client: ApiClient, app?: string): Promise<string> {
  const call = (client as Partial<ApiClient>).learnSuggestions;
  if (typeof call !== 'function') return '';
  try {
    const r = await call(app ? { app } : {});
    return terminalClean(renderSuggestions(r.suggestions));
  } catch {
    return '';
  }
}
