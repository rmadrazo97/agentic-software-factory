// Socket Mode envelopes → one `TeamInbound` (api.slack.com/apis/socket-mode: `events_api` and
// `slash_commands` envelopes; api.slack.com/events/app_mention; the slash command payload of
// api.slack.com/interactivity/slash-commands). Nothing here is trusted: every field comes from the
// envelope, and the gate (`gate.ts`) decides. The text is kept as data and never parsed for links.

export interface TeamInbound {
  /** `mention`: an `app_mention` event; `command`: the slash command; `other`: anything else. */
  via: 'mention' | 'command' | 'other';
  /** `event_id` for an event, `trigger_id` for a command: a redelivery keeps it. */
  dedupeId: string | null;
  /** The envelope's `team_id`. */
  workspaceId: string | null;
  /** Every other team field present (`event.team`, `user_team`, `source_team`, `context_team_id`); all must match. */
  otherTeamIds: string[];
  /** An enterprise ID is present (`enterprise_id`, `context_enterprise_id`), or the install is org-wide. */
  enterprise: boolean;
  /** The envelope says the channel is shared with another organisation (Slack Connect). */
  externalShared: boolean;
  userId: string | null;
  channelId: string | null;
  /** The slash command's name (`/factory`); null for an event. */
  command: string | null;
  subtype: string | null;
  botId: string | null;
  hasFiles: boolean;
  text: string;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}
function obj(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function truthy(v: unknown): boolean {
  return v === true || v === 'true';
}

/** A team field: absent is fine; present and not a string counts as a mismatch (`'?'`). */
function teamField(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  return typeof v === 'string' ? v : '?';
}

export function toTeamInbound(envelope: unknown): TeamInbound {
  const env = obj(envelope);
  const payload = obj(env.payload);
  if (env.type === 'slash_commands') {
    return {
      via: 'command',
      dedupeId: str(payload.trigger_id),
      workspaceId: str(payload.team_id),
      otherTeamIds: [payload.user_team, payload.source_team].map(teamField).filter((t): t is string => t !== null),
      enterprise: str(payload.enterprise_id) !== null || truthy(payload.is_enterprise_install),
      externalShared: truthy(payload.is_ext_shared_channel),
      userId: str(payload.user_id),
      channelId: str(payload.channel_id),
      command: str(payload.command),
      subtype: null,
      botId: null,
      hasFiles: false,
      text: typeof payload.text === 'string' ? payload.text : '',
    };
  }
  const event = obj(payload.event);
  const isEvent = env.type === 'events_api' && payload.type === 'event_callback';
  return {
    via: isEvent && event.type === 'app_mention' ? 'mention' : 'other',
    dedupeId: str(payload.event_id),
    workspaceId: str(payload.team_id),
    otherTeamIds: [event.team, event.user_team, event.source_team, payload.context_team_id]
      .map(teamField)
      .filter((t): t is string => t !== null),
    enterprise:
      str(payload.enterprise_id) !== null ||
      str(payload.context_enterprise_id) !== null ||
      truthy(payload.is_enterprise_install),
    externalShared: truthy(payload.is_ext_shared_channel),
    userId: str(event.user),
    channelId: str(event.channel),
    command: null,
    subtype: str(event.subtype),
    botId: str(event.bot_id),
    hasFiles: Array.isArray(event.files) && event.files.length > 0,
    text: typeof event.text === 'string' ? event.text : '',
  };
}
