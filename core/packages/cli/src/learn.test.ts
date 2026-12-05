// AU-17: `factory digest` and `factory needs-you` add the rule suggestions only when the service
// serves them; off (not-found), on any fault, or with no suggestion, the output is today's.
import { type ApiClient, ApiError, ruleSnippet } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { suggestionsBlock } from './learn.js';

const rule = { app: 'getrusty', routes: ['direct' as const], requesters: ['owner' as const], expires: '2027-03-05' };
const client = (fn: ApiClient['learnSuggestions'] | undefined) => ({ learnSuggestions: fn }) as unknown as ApiClient;

describe('AU-17 suggestions in the CLI', () => {
  it('off, failing, empty or absent: nothing is added', async () => {
    expect(
      await suggestionsBlock(
        client(async () => {
          throw new ApiError('not-found', 'no such action');
        }),
      ),
    ).toBe('');
    expect(await suggestionsBlock(client(async () => ({ suggestions: [] })))).toBe('');
    expect(await suggestionsBlock(client(undefined))).toBe('');
  });

  it('on: the line and the exact policy lines, marked as not applied', async () => {
    const out = await suggestionsBlock(
      client(async () => ({
        suggestions: [{ app: 'getrusty', route: 'direct', accepted: 6, days: 30, rule, snippet: ruleSnippet(rule) }],
      })),
      'getrusty',
    );
    expect(out).toContain('not applied');
    expect(out).toContain(
      'You accepted 6 direct items on getrusty in 30 days with no changes requested — add a standing rule?',
    );
    expect(out).toContain('      routes: [direct]');
    expect(out).toContain('      requesters: [owner]');
    expect(out).toContain('      expires: 2027-03-05');
  });
});
