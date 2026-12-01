// The attribute allow-list and the event table moved to `@asf/api` (`export.ts`) at wave A
// (request ahead-v04-otlp item 4), with every code field tightened to an enumeration; this package
// may import `@asf/seams` only, which re-exports them.
export {
  ATTRIBUTE_ALLOW_LIST,
  ENVIRONMENTS,
  type Environment,
  EVENT_LEVELS,
  EXTRA_CLASSES,
  type ExtraKey,
  eventLevel,
  LEVELS,
  type Level,
  OBSERVATION_TYPES,
  type ObservationType,
  RESOURCE_ALLOW_LIST,
  SPAN_NAME_CLASS,
  TELEMETRY_EVENTS,
  type TelemetryEventName,
  type ValueClass,
} from '@asf/seams';
