// Remote MCP door P6 (spec 5.3): the service's own layer for a `remote` caller. Whatever a door
// lists, a call marked `remote` reaches only what the applied policy serves on the public listener
// now (`remoteMcpActions`): by default the three read actions; `text` adds `config`; `write` adds the
// run-control actions (`answer` only while `mcp` is a decision door); `ask` needs both. Never
// `onboard`, `getStepInput`, `settingsPropose`, `accept` or `replay`.
import {
  ApiError,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  type InvokeCaller,
  REMOTE_MCP_OFF,
  type RemoteMcpPolicy,
} from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type Caller, type ServiceLogger } from './context.js';
import { createHttpApi, type HttpApi, remoteInput, remoteRefusal } from './http.js';

const OWNER = { login: 'owner', id: 4242 };
const remote: InvokeCaller = { door: 'mcp', user: OWNER, remote: true };
const pol = (text: boolean, write: boolean, mcpDecides = false): RemoteMcpPolicy => ({ text, write, mcpDecides });
const served = (name: string, p?: RemoteMcpPolicy) => remoteRefusal(name, remote, p) === null;

describe('remote MCP door P6: remoteRefusal follows the applied policy', () => {
  it('not remote: never refused here', () => {
    expect(remoteRefusal('kill', { door: 'mcp', user: OWNER })).toBeNull();
    expect(remoteRefusal('onboard', { door: 'cli' }, pol(true, true, true))).toBeNull();
  });

  it('default (and no policy): the three read actions only', () => {
    for (const p of [undefined, REMOTE_MCP_OFF]) {
      expect(['whoami', 'needsYou', 'status'].every((n) => served(n, p))).toBe(true);
      for (const n of ['config', 'request', 'kill', 'pause', 'answer', 'ask']) expect(served(n, p), n).toBe(false);
    }
    const err = remoteRefusal('kill', remote);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'forbidden', rule: 'remote-door' });
  });

  it('text: config too; write: the run-control actions; answer needs mcp as a decision door; ask needs both', () => {
    expect(served('config', pol(true, false))).toBe(true);
    expect(served('kill', pol(true, false))).toBe(false);
    for (const n of ['request', 'pause', 'resume', 'retry', 'kill', 'close'])
      expect(served(n, pol(false, true)), n).toBe(true);
    expect(served('config', pol(false, true))).toBe(false);
    expect(served('answer', pol(false, true, false))).toBe(false);
    expect(served('answer', pol(false, true, true))).toBe(true);
    expect(served('ask', pol(true, false))).toBe(false);
    expect(served('ask', pol(false, true))).toBe(false);
    expect(served('ask', pol(true, true))).toBe(true);
  });

  it('never, whatever the policy: onboard, getStepInput, settingsPropose, accept, replay, digest, history', () => {
    for (const n of ['onboard', 'getStepInput', 'settingsPropose', 'accept', 'replay', 'digest', 'history', 'undo']) {
      expect(served(n, pol(true, true, true)), n).toBe(false);
    }
  });

  it('a remote call that is not the MCP door’s verified person is refused, policy or not', () => {
    expect(remoteRefusal('status', { door: 'mcp', remote: true }, pol(true, true, true))).not.toBeNull();
    expect(remoteRefusal('status', { door: 'cli', user: OWNER, remote: true }, pol(true, true, true))).not.toBeNull();
  });
});

// Through the API's own in-process invoker (what the MCP door's public listener calls): the policy is
// read at each call, and a served remote `request` reaches its handler marked `remote`, so the item's
// origin is `other` (`requestOriginFor`) and no standing rule accepts it.
describe('remote MCP door P6: the in-process invoker', () => {
  const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
  let api: HttpApi | null = null;
  afterEach(async () => {
    await api?.close();
    api = null;
  });

  function build(remotePolicy?: () => RemoteMcpPolicy) {
    const calls: { name: string; caller: Caller; input?: unknown }[] = [];
    api = createHttpApi({
      apiToken: 'T'.repeat(48),
      owner: OWNER,
      log: quiet,
      ...(remotePolicy ? { remotePolicy } : {}),
    });
    for (const name of HTTP_ACTION_NAMES) {
      const handler: ActionHandler<HttpActionName> = async (got, caller) => {
        calls.push({ name, caller, input: got });
        if (name === 'request') return { key: 'ASF-1', state: 'created' } as never;
        if (name === 'config') return {} as never;
        if (name === 'pause') return { paused: true } as never;
        throw new Error('unused');
      };
      api.forModule(ACTION_OWNERS[name]).handle(name, handler);
    }
    return { api, calls };
  }
  const input = { app: 'shop', text: 'Add a dark mode toggle' };

  it('write on: a remote request reaches its handler marked remote; a loopback one is not marked', async () => {
    let p = pol(false, true);
    const { api, calls } = build(() => p);
    await expect(api.invoker.call('request', input, remote)).resolves.toEqual({ key: 'ASF-1', state: 'created' });
    expect(calls[0]?.caller.remote).toBe(true);
    await api.invoker.call('request', input, { door: 'mcp', user: OWNER });
    expect(calls[1]?.caller).not.toHaveProperty('remote');
    // Only `request` carries the mark into its handler.
    await api.invoker.call('pause', {}, remote);
    expect(calls[2]?.caller).not.toHaveProperty('remote');
    // The policy is read at each call: switched off, the next remote request is refused.
    p = REMOTE_MCP_OFF;
    await expect(api.invoker.call('request', input, remote)).rejects.toMatchObject({ rule: 'remote-door' });
    expect(calls).toHaveLength(3);
  });

  it('text on: a remote config never refreshes (refresh is dropped); a loopback one keeps it', async () => {
    const { api, calls } = build(() => pol(true, false));
    await api.invoker.call('config', { refresh: true }, remote).catch(() => undefined);
    await api.invoker.call('config', { refresh: true }, { door: 'mcp', user: OWNER }).catch(() => undefined);
    expect(calls.map((c) => c.input)).toEqual([{}, { refresh: true }]);
    expect(remoteInput('config', { remote: true }, { refresh: true })).toEqual({});
    expect(remoteInput('status', { remote: true }, { refresh: true })).toEqual({ refresh: true });
    expect(remoteInput('config', {}, { refresh: true })).toEqual({ refresh: true });
  });

  it('no policy, or one that throws: refused before the handler runs', async () => {
    for (const p of [
      undefined,
      () => {
        throw new Error('config unreadable');
      },
    ]) {
      const { api, calls } = build(p);
      await expect(api.invoker.call('request', input, remote)).rejects.toMatchObject({
        code: 'forbidden',
        rule: 'remote-door',
      });
      await expect(api.invoker.call('pause', {}, remote)).rejects.toMatchObject({ rule: 'remote-door' });
      expect(calls).toEqual([]);
      await api.close();
    }
  });
});
