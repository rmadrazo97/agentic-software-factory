// Events (plan-v0.8 3.6; V8-4): `sre`'s three polled kinds, opened from fixed fields only (inv-81).
// The intake module ticks the poll (`intake/index.ts`).
export { eventDraftBrief, eventFieldsOf } from './fields.js';
export {
  EVENT_LOOKBACK_MS,
  type EventsCtx,
  type EventsReport,
  type EventsStore,
  openEventItem,
  pollSreEvents,
  UPDATE_BOT_IDS,
} from './poll.js';
