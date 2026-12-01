// The credential registry (plan-v0.8 3.1, inv-79): pure checks and the per-run resolution the egress
// plan, the run's start and apply use. No module record: nothing here has an action or a tick.
export {
  appCredentialNames,
  appCredentials,
  CREDENTIAL_RULES,
  type CredentialProblem,
  type CredentialReader,
  CredentialRefused,
  type CredentialRule,
  checkCredentialRegistry,
  credentialSecrets,
  hasLivePrefix,
  LIVE_KEY_PREFIXES,
  MODEL_CREDENTIAL,
  modelCredentialFile,
  modelCredentialProblem,
  readCredentialFile,
  registryOf,
  registryProblems,
  runRegistryOf,
  serviceSecretResolver,
  unregisteredCredentialProblems,
} from './registry.js';
