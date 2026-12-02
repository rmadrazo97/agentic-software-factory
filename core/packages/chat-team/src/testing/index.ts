// Test helpers (`@asf/chat-team/testing`): the Slack HTTP fake, Socket Mode envelopes and a
// stand-in for the service side of `TeamApi`. Test code only.
export { channelMessageEnvelope, commandEnvelope, mentionEnvelope } from './envelopes.js';
export { type FakeCall, type FakePost, FakeSlackApi, type FakeUser } from './fake-slack-api.js';
export {
  CHANNEL,
  forgeSession,
  type Harness,
  linkPerson,
  ORIGIN,
  OTHER_CHANNEL,
  PEOPLE,
  startHarness,
  TEAM,
} from './harness.js';
export { fakePersonOf } from './person.js';
export { type ServiceCall, StubTeamService } from './team-service.js';
