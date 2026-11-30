# I-015: Act as the person who asked

> **Idea** · **ID:** I-015 · **Status:** rejected · **Date:** 2026-11-29
> **Origin:** [S-120](../sources/articles/pagerduty-slack-account-linking-and-permissions.md), [S-121](../sources/articles/openai-codex-enterprise-roles-and-chat-identity.md), [S-119](../sources/articles/github-chatops-hubot-deploys-and-on-call.md) · **Related:** [F-004](../findings/F-004-one-server-thin-clients.md), Q10

## The idea
Each person links their chat account to a factory user and a git identity. The bot holds credentials, but every run executes as, and is credited to, the requester. Unlinked users can only file requests.

## Why it matters
Keeps accountability (I-008) and existing permissions intact when work starts from a shared chat channel.

## How it could apply to our factory
One of the three things we build: the identity link. Permissions come from git and only narrow from there.

## Open questions / risks
How do non-engineers without git accounts get an identity?

## Verdict
Rejected 2026-11-29: superseded by F-013. Runs act *for* the requester, not *as* them.
