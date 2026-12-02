// Test helpers: an HTTP fake of GitHub's web flow and `GET /user`, a stub of the service's accept
// side, a scripted browser and a harness that wires them to a page on loopback. Tests only.
export { type BrowserResponse, field, type RequestOptions, TestBrowser } from './browser.js';
export { type FakeClient, FakeIdp, type FakeIdpQuirks, type FakeUser } from './fake-idp.js';
export {
  BRIEF,
  FACTORY_CLIENT,
  freePort,
  type Harness,
  IDENTITY_CLIENT,
  KEY,
  OWNER,
  STRANGER,
  startHarness,
} from './harness.js';
export { StubService, type StubServiceOptions } from './stub-service.js';
