// Remote MCP door P6 (spec 5.3): the service's own layer for a `remote` caller. Whatever a door
// lists, a call marked `remote` reaches only what the applied policy serves on the public listener
// now (`remoteMcpActions`): by default the three read actions; `text` adds `config`; `write` adds the
// run-control actions (`answer` only while `mcp` is a decision door); `ask` needs both. Never
// `onboard`, `getStepInput`, `settingsPropose`, `accept` or `replay`.
import { ApiError, type InvokeCaller, REMOTE_MCP_OFF, type RemoteMcpPolicy } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { remoteRefusal } from './http.js';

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
