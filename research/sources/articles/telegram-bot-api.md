# Telegram Bot API

> **Source record**
> - **ID:** S-114
> - **Author / org:** Telegram
> - **Type:** article (official API reference)
> - **Date:** living document; latest changelog entry "Bot API 10.5", November 22, 2026
> - **URL:** https://core.telegram.org/bots/api
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: full page downloaded; only the sections relevant here were read (recent changes, getting updates, sendMessageDraft, inline keyboards and callback queries, forum topics, privacy mode). Bots FAQ and rate-limit guidance not read.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted docs)

## Summary
Telegram's Bot API is a plain HTTPS API (token from @BotFather) that is the simplest of the three chat platforms to wire a coding agent to. Updates arrive either by long polling (`getUpdates`, no public URL needed, ideal for a bridge running on a developer's machine) or by webhook. It has the primitives a coding-agent bridge needs: inline keyboards with callback queries (approve/deny buttons), message editing (status updates), forum topics, now also in private chats with the bot (one topic per task or project), and since recent versions native streaming drafts (`sendMessageDraft`) for private chats. In groups, bots run in privacy mode by default and only see commands, replies and mentions.

## Detailed notes
- **Receiving updates:** two mutually exclusive ways, `getUpdates` (long polling, with `offset`, `timeout`, `allowed_updates`) or `setWebhook` (ports 443, 80, 88, 8443; optional self-signed cert). Updates are held on the server up to 24 hours.
- **Buttons and approvals:** `InlineKeyboardMarkup` of `InlineKeyboardButton` rows; pressing a callback button produces a `callback_query`; clients show a progress bar until the bot calls `answerCallbackQuery`, so the bot must always answer. Recent versions added disabled buttons and ephemeral replies to callback queries (visible only to the user who pressed).
- **Streaming:** `sendMessageDraft` streams a partial message to a user while it is generated; the draft is an ephemeral ~30-second preview and the final text must be sent with `sendMessage` to persist. It targets private chats. A rich-message variant exists (`sendRichMessageDraft`), and Bot API 10.3 (Aug 2026) added `can_stop` / `keep_on_stop` parameters.
- **Topics:** `createForumTopic` works in forum supergroups (bot needs `can_manage_topics`) and in private chats with the bot; links of the form `t.me/<bot>/<message_thread_id>` open a private topic. Bot API 10.5 added `setMySettings` (privacy mode, group joining, forum topic mode in private chats, callback query mode) and an optional topic sidebar in private chats.
- **Privacy mode:** in groups a bot in privacy mode receives only commands, replies to its messages and mentions; it can be disabled.
- **Cadence:** frequent releases (10.2, 10.3 Aug 2026, 10.4 Nov 9, 10.5 Nov 22, 2026).

## Key quotes
1. "There are two mutually exclusive ways of receiving updates for your bot - the getUpdates method on one hand and webhooks on the other." (Getting updates)
2. "Use this method to stream a partial message to a user while the message is being generated." (sendMessageDraft)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| New topic (Q10); our docs don't mention Telegram yet | — | new |

## Relevance to our framework
- **Company size:** best fit for solo founders and small startups (personal phone access to their agent); rarely an official company tool at SMB scale, and Telegram has no enterprise SSO or admin consent model.
- **Build vs reuse:** smallest build of the three platforms: a long-polling bridge needs no public endpoint, no app review and no tenant admin. Better still, reuse a cross-platform adapter (S-115) or an existing bridge (S-116, S-118).
- **License / neutrality:** free public API; neutral with respect to models and agents.
- **Integration pattern:** one private forum topic per task/session (maps to "thread = session"); inline keyboard for tool-approval prompts; edit-in-place or `sendMessageDraft` for progress streaming; allowlist Telegram user IDs because there is no org identity.
