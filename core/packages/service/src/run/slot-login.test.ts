// Decision 93: a slot VM's broken seat login is told from the harness's result and stderr.
import { describe, expect, it } from 'vitest';
import { seatLoginFailed } from './slot-login.js';

const json = (result: string) => JSON.stringify({ type: 'result', is_error: true, result });

describe('seatLoginFailed', () => {
  it("is true when the harness's result or stderr says the login is missing, expired or revoked", () => {
    for (const res of [
      { stdout: json('Invalid API key · Please run /login'), stderr: '' },
      {
        stdout: json('OAuth token has expired. Please obtain a new token or refresh your existing token.'),
        stderr: '',
      },
      { stdout: '', stderr: 'Error: Not logged in' },
      { stdout: json('API Error: 401 {"type":"error","error":{"type":"authentication_error"}}'), stderr: '' },
      { stdout: 'not json: please run /login', stderr: '' },
    ]) {
      expect(seatLoginFailed(res), JSON.stringify(res)).toBe(true);
    }
  });

  it('is false for any other failure, or an empty result', () => {
    for (const res of [
      { stdout: json('Reached max turns'), stderr: '' },
      { stdout: json('the tests failed'), stderr: 'exit 1' },
      { stdout: '', stderr: '' },
    ]) {
      expect(seatLoginFailed(res), JSON.stringify(res)).toBe(false);
    }
  });

  it('looks at the first 64 KiB only', () => {
    expect(seatLoginFailed({ stdout: '', stderr: `${'x'.repeat(64 * 1024)}Not logged in` })).toBe(false);
  });
});
