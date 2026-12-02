// v1.x CHT (wave 2 wiring): the team door's process. `factory up` starts `node dist/team-main.js`
// when `slack-team.yaml` exists (`DeployConfig.chat` set; with it absent nothing of this runs and the
// v0.1 pinned DM door stays the only chat door). It reads its 0600 files, dials Slack's Socket Mode,
// and hands each inbound to `@asf/chat-team`'s door: gate → once → who → linked? → one action as
// that person → a fixed reply in the person's own DM (CHT-1, CHT-3, CHT-5).
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LOCAL_FILES } from '@asf/api';
import {
  createSlackPoster,
  createSlackWeb,
  type SlackWeb,
  startTeamDoor,
  type TeamApi,
  type TeamDoor,
} from '@asf/chat-team';
import { apiBaseUrl, loadApiToken } from './config.js';
import type { DoorLogger } from './log.js';
import { createTeamApiClient } from './team-api.js';
import { loadSlackTeamConfig, readTokenFile, type SlackTeamConfig } from './team-config.js';
import { createBoltTeamPort, type TeamSocketPort } from './team-port.js';

export interface TeamRunDeps {
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  logger: DoorLogger;
  /** Tests: the Socket Mode port, Slack's Web API and the service client. */
  makePort?: (config: SlackTeamConfig, tokens: { botToken: string; appToken: string }) => TeamSocketPort;
  makeWeb?: () => SlackWeb;
  makeApi?: (baseUrl: string, apiToken: string) => TeamApi;
}

export interface RunningTeamDoor {
  door: TeamDoor;
  stop(): Promise<void>;
}

export async function runSlackTeamDoor(d: TeamRunDeps): Promise<RunningTeamDoor> {
  const home = d.homeDir ?? homedir();
  const config = await loadSlackTeamConfig(join(home, LOCAL_FILES.slackTeam));
  // fix-cht-shd (security review w23 finding 3): the team door's own token, which reaches only the
  // team routes and the link actions; never the pinned DM door's, which acts as the owner.
  const apiToken = await loadApiToken(join(home, LOCAL_FILES.slackTeamApiToken));
  const botToken = await readTokenFile(config.botTokenFile, 'xoxb-');
  const appToken = await readTokenFile(config.appTokenFile, 'xapp-');
  const baseUrl = apiBaseUrl(d.env ?? process.env);
  const api = d.makeApi ? d.makeApi(baseUrl, apiToken) : createTeamApiClient({ baseUrl, apiToken });
  const web = d.makeWeb ? d.makeWeb() : createSlackWeb();
  const info = (line: string) => d.logger.info(line);
  const poster = createSlackPoster({ web, botToken, log: (l) => d.logger.warn(l) });
  const port = d.makePort
    ? d.makePort(config, { botToken, appToken })
    : createBoltTeamPort({
        workspaceId: config.workspaceId,
        history: config.history,
        botToken,
        appToken,
        logger: d.logger,
      });
  let door: TeamDoor | null = null;
  const socket = await port.start(async (m) => {
    await door?.handle(m);
  });
  door = startTeamDoor({
    chat: {
      workspace: config.workspaceId,
      history: config.history,
      channels: new Set(config.channels),
      origin: config.origin,
      linkUrl: `${config.origin}/chat/link`,
    },
    botUserId: socket.botUserId,
    workspaceName: socket.workspaceName || config.workspaceId,
    lookupUser: (id) => web.usersInfo(botToken, id),
    api,
    poster,
    log: info,
  });
  d.logger.info(`team door started (history ${config.history ? 'on' : 'off'})`);
  const started = door;
  return {
    door: started,
    stop: () => port.stop(),
  };
}
