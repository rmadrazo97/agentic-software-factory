// Items (plan-v0.8 3.2; V8-4): the tracker door's gate, poll, triage text and Ring 0 export. The
// intake module ticks the poll (`intake/index.ts`); `factory-admin tracker export` is `admin.ts`.

// AU-2 (plan-autonomy §3): app trackers, status comments, owner comments as follow-ups, answers.
export { type AnswerPollReport, actsAsAnswer, pollTriageAnswers } from './answers.js';
export {
  type AppTrackerLabelView,
  type AppTrackerRef,
  appTrackerRefs,
  MAX_APP_TRACKERS,
  type RoutedTrackerDeps,
  routedTracker,
} from './app-trackers.js';
export { type ExportReport, type ExportStore, exportOpenItems, type MapLegacyItem } from './export.js';
export {
  actsAsFollowUp,
  createFollowUp,
  FOLLOW_UP_COMMAND,
  FOLLOW_UP_ORIGIN,
  type FollowUpDeps,
  type FollowUpInput,
  type FollowUpResult,
  followUpRequestOf,
  followUpsOn,
  plainCommentBy,
  pollFollowUps,
} from './follow-up.js';
export { type FollowUpWait, followUpWaitLine, followUpWaitsForPerson } from './follow-up-parent.js';
export { followUpStart, withFollowUpStarts } from './follow-up-start.js';
export { type GateVerdict, type ItemStage, itemBlockers, judgeAuthor, mayStart } from './gate.js';
export { serialItems } from './lock.js';
export { type PollCtx, type PollReport, type PollStore, pollApp, pollTrackerItems } from './poll.js';
export {
  privateTracker,
  TRACKER_PUBLIC_MESSAGE,
  type TrackerPrivacy,
  type TrackerPrivacyDeps,
  trackerPrivacy,
} from './privacy.js';
export { TRIAGE_TEXT_MAX, type TriageText, triageTextOf } from './text.js';
export { mayComment, postTrackerUpdates, renderUpdate, trackerUpdatesOf, type Update } from './updates.js';
