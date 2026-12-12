// Reference fakes (plan §4): the executable specification of each seam. Test code only
// (dependency-cruiser refuses an import from shipped code).
export { FakeAdvisorySource, FakeDependencyScanner } from './advisory.js';
export { FakeClock } from './clock.js';
export { FakeDumpStore } from './dump-store.js';
export {
  editBehaviour,
  FAKE_CLAUDE_ADDED_CRITERION,
  FAKE_CLAUDE_AGENTS_MD,
  FAKE_CLAUDE_BEHAVIOURS,
  FAKE_CLAUDE_CRITERION,
  FAKE_CLAUDE_EDIT_FILE,
  FAKE_CLAUDE_ENV,
  FAKE_CLAUDE_HOSTILE_CALLS,
  FAKE_CLAUDE_RAISE_INPUT,
  FAKE_CLAUDE_TOOL_CALLS,
  type FakeClaudeBehaviour,
  onboardBehaviour,
  writeSpecBehaviour,
} from './fake-claude.js';
export { FakeIdp, type FakeIdpMetadata, type FakeIdpOptions, type FakeIdpUser } from './fake-idp.js';
export {
  FAKE_DEFAULT_RULES,
  type FakeAnnotation,
  FakeForge,
  type FakeForgeOptions,
  type FakeForgeRead,
  type FakeStatusWrite,
  fakeRepo,
  MergeGuardTripped,
} from './forge.js';
export {
  type FakeClaudeScript,
  FakeHarness,
  type FakeHarnessOptions,
  HARNESS_FILES,
  parseClaudeResult,
} from './harness.js';
export { FakeMeter, type FakeMeterCall, type FakeMeterOptions, type FakeMeterStep } from './meter.js';
export {
  type CollectedRequest,
  type CollectedSpan,
  type CollectedValue,
  type CollectorReply,
  decodeTraceRequest,
  encodeTraceRequest,
  OtlpCollector,
} from './otlp-collector.js';
export { FakeProxy } from './proxy.js';
export { type FakeModule, FakeRecipeRunner, type FakeRecipeRunnerOptions } from './recipe-runner.js';
export {
  FAKE_KEY_PLACEHOLDER,
  FAKE_KEY_RE,
  FAKE_MODEL_HOST,
  FAKE_MODEL_PATH,
  FAKE_SEAT_PASS_THROUGH,
  type FakeKeyRouteOptions,
  fakeKeyRoute,
  fakeSeatRoute,
} from './route.js';
export { FakeSandbox, type FakeSandboxOptions } from './sandbox.js';
export { RecordingTelemetry } from './telemetry.js';
export { type FakeAuthor, FakeTracker } from './tracker.js';
