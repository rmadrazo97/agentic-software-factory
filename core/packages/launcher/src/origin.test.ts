import { describe, expect, it } from 'vitest';
import { parseOriginUrl, sameRepo } from './origin.js';

describe('parseOriginUrl', () => {
  it.each([
    ['https://github.com/owner/my-app.git', { owner: 'owner', name: 'my-app' }],
    ['https://github.com/owner/my-app', { owner: 'owner', name: 'my-app' }],
    ['https://github.com/owner/my-app/', { owner: 'owner', name: 'my-app' }],
    ['git@github.com:owner/my-app.git', { owner: 'owner', name: 'my-app' }],
    ['ssh://git@github.com/owner/my.app.git', { owner: 'owner', name: 'my.app' }],
    ['https://GitHub.com/Owner/My-App.git', { owner: 'Owner', name: 'My-App' }],
  ])('%s', (url, repo) => {
    expect(parseOriginUrl(url)).toEqual(repo);
  });

  it.each([
    'https://gitlab.com/owner/my-app.git',
    'https://github.com.evil.example/owner/my-app.git',
    'https://github.com/owner/my-app/extra',
    '/srv/git/my-app.git',
    'file:///srv/git/my-app.git',
    'not a url',
  ])('refuses %s', (url) => {
    expect(parseOriginUrl(url)).toBeNull();
  });

  it('compares without case', () => {
    expect(sameRepo({ owner: 'Owner', name: 'My-App' }, { owner: 'owner', name: 'my-app' })).toBe(true);
    expect(sameRepo({ owner: 'owner', name: 'my-app' }, { owner: 'owner', name: 'my-app2' })).toBe(false);
  });
});
