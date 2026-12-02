// Socket Mode envelopes as Slack sends them (api.slack.com/apis/socket-mode, the `app_mention`
// event page and the slash command payload), for tests. Override any field to make a hostile one.
let seq = 0;

export interface EnvelopeOver {
  team?: string;
  user?: string;
  channel?: string;
  text?: string;
  event?: Record<string, unknown>;
  payload?: Record<string, unknown>;
}

export function mentionEnvelope(o: EnvelopeOver & { team: string; user: string; channel: string; text: string }) {
  seq += 1;
  const ts = `1764600000.${String(seq).padStart(6, '0')}`;
  return {
    envelope_id: `env-${seq}`,
    type: 'events_api',
    accepts_response_payload: false,
    retry_attempt: 0,
    retry_reason: '',
    payload: {
      token: 'verification-token-unused',
      team_id: o.team,
      api_app_id: 'A0FACTAPP',
      type: 'event_callback',
      event_id: `Ev0MENTION${seq}`,
      event_time: 1764600000 + seq,
      authorizations: [
        { enterprise_id: null, team_id: o.team, user_id: 'U0FACTBOT', is_bot: true, is_enterprise_install: false },
      ],
      is_ext_shared_channel: false,
      context_team_id: o.team,
      context_enterprise_id: null,
      event: {
        type: 'app_mention',
        user: o.user,
        text: o.text,
        ts,
        channel: o.channel,
        event_ts: ts,
        team: o.team,
        ...o.event,
      },
      ...o.payload,
    },
  };
}

export function commandEnvelope(o: EnvelopeOver & { team: string; user: string; channel: string; text: string }) {
  seq += 1;
  return {
    envelope_id: `env-${seq}`,
    type: 'slash_commands',
    accepts_response_payload: true,
    payload: {
      token: 'verification-token-unused',
      team_id: o.team,
      team_domain: 'acme',
      channel_id: o.channel,
      channel_name: o.channel.startsWith('D') ? 'directmessage' : 'team',
      user_id: o.user,
      user_name: 'someone',
      command: '/factory',
      text: o.text,
      api_app_id: 'A0FACTAPP',
      is_enterprise_install: 'false',
      response_url: 'https://hooks.slack.com/commands/T0/1/abc',
      trigger_id: `${seq}.1764600000.trigger`,
      ...o.payload,
    },
  };
}

/** A plain channel message (`message.channels`): not addressed to the door. */
export function channelMessageEnvelope(o: { team: string; user: string; channel: string; text: string }) {
  seq += 1;
  const ts = `1764600000.${String(seq).padStart(6, '0')}`;
  return {
    envelope_id: `env-${seq}`,
    type: 'events_api',
    payload: {
      team_id: o.team,
      type: 'event_callback',
      event_id: `Ev0MSG${seq}`,
      event: {
        type: 'message',
        channel_type: 'channel',
        user: o.user,
        text: o.text,
        ts,
        channel: o.channel,
        team: o.team,
      },
    },
  };
}
