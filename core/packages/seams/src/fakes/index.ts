// Reference fakes (plan §4): the executable specification of each seam. Test code only
// (dependency-cruiser refuses an import from shipped code).
export { FakeClock } from './clock.js';
export {
  editBehaviour,
  FAKE_CLAUDE_AGENTS_MD,
  FAKE_CLAUDE_BEHAVIOURS,
  FAKE_CLAUDE_EDIT_FILE,
  FAKE_CLAUDE_ENV,
  type FakeClaudeBehaviour,
} from './fake-claude.js';
export { FAKE_DEFAULT_RULES, FakeForge, type FakeForgeOptions, type FakeStatusWrite, fakeRepo } from './forge.js';
export {
  type FakeClaudeScript,
  FakeHarness,
  type FakeHarnessOptions,
  HARNESS_FILES,
  parseClaudeResult,
} from './harness.js';
export { fakeSeatRoute } from './route.js';
export { FakeSandbox, type FakeSandboxOptions } from './sandbox.js';
export { RecordingTelemetry } from './telemetry.js';
