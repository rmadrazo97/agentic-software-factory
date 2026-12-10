import { ForgeError } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { PublishError } from '../publish/publisher.js';
import { publishErrorFields } from './worker.js';

// Issue #73: `run.publish_error` names why, with fixed codes only (never an error's message).
describe('publishErrorFields', () => {
  it('a PublishError: its code, the forge code behind it, and whether a commit was pushed', () => {
    expect(publishErrorFields(new PublishError('forge-unavailable', 'a'.repeat(40), 'not-found'))).toEqual({
      error: 'PublishError',
      code: 'forge-unavailable',
      forgeCode: 'not-found',
      pushed: true,
    });
    expect(publishErrorFields(new PublishError('parent-missing'))).toEqual({
      error: 'PublishError',
      code: 'parent-missing',
      pushed: false,
    });
  });
  it('another error: its name and fixed code; never free text', () => {
    expect(publishErrorFields(new ForgeError('unavailable', 'https://x-access-token:dummy@github.com'))).toEqual({
      error: 'ForgeError',
      code: 'unavailable',
    });
    const odd = Object.assign(new Error('boom'), { code: 'has spaces / and text' });
    expect(publishErrorFields(odd)).toEqual({ error: 'Error' });
    expect(publishErrorFields('nope')).toEqual({ error: 'unknown' });
  });
});
