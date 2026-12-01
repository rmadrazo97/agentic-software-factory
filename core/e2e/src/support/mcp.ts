// v0.3 §3.6: the person's own agent at the MCP door. It signs in the way an MCP client does (the
// door's protected-resource metadata names the fake IdP; PKCE with the identity App's client ID),
// then calls tools with the bearer it got. The fake IdP signs the person in at once.
import { callDoorTool, listDoorTools, signInToDoor, type ToolCallResult } from '@asf/mcp';
import { OAUTH_CLIENT_ID, type World } from './world.js';

export const REDIRECT_URL = 'http://127.0.0.1:53682/callback';

/** The person's browser at the fake IdP: signed in at once, redirected with the code. */
async function browse(u: URL): Promise<string> {
  const r = await fetch(u, { redirect: 'manual' });
  return new URL(r.headers.get('location') ?? '').searchParams.get('code') ?? '';
}

/** Signs in to the door at `url` (default: the service's `/mcp`); returns the bearer. */
export function signIn(w: World, url: string = w.svc.mcpUrl): Promise<string> {
  return signInToDoor({ url, clientId: OAUTH_CLIENT_ID, redirectUrl: REDIRECT_URL, browse });
}

/** One tool call at `/mcp` (or `url`). */
export function tool(
  w: World,
  token: string | null,
  name: string,
  args: Record<string, unknown> = {},
  url: string = w.svc.mcpUrl,
): Promise<ToolCallResult> {
  return callDoorTool({ url, token, name, args });
}

/** The tools a bearer is shown at `url`. */
export function tools(w: World, token: string | null, url: string = w.svc.mcpUrl) {
  return listDoorTools({ url, token });
}

/** The value of a tool call that must succeed. */
export async function value<T = Record<string, unknown>>(r: Promise<ToolCallResult>): Promise<T> {
  const out = await r;
  if (!out.ok) throw new Error(`tool call refused: ${JSON.stringify(out)}`);
  return out.value as T;
}

/** The `/session` endpoint of the door (what the launcher's config names). */
export function sessionUrl(w: World): string {
  return w.svc.mcpUrl.replace(/\/mcp$/, '/session');
}
