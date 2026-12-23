// plan-ofs §6.3, §7.1 (WP2c): the shape of `factory.yaml x-asf.deployment`, the code half of the
// legacy `DeployConfig`. It is `DeploySchema` with the keys §7.1 moves into code from elsewhere
// (`environment`, row 10; `spikeS3.settingsMayLoadMidRun`, row 35), a run credential naming its
// binding (`secret`, row 18) instead of a file, and the model keys reduced to their `secretRef`
// (a name the key route matches on, never a value; row 16, asked in WP2c). `sandbox` lacks the
// host's half (`e2bUrl`, `envdUrl` and the key file; row 11). The service-secret registry entries
// keep their legacy shape so the profile table can name, and refuse, them.
// `@asf/factory` generates `schemas/x-asf/deployment.schema.json` from it (docs; A2 walks it).
import { z } from 'zod';
import { ClientSecretSchema, DeploySchema, RunCredentialSchema, TokenSecretSchema } from './deploy.js';
import { SecretRefSchema } from './deploy-model.js';
import { SecretNameSchema } from './host.js';

/** A run credential in code: the legacy entry with `secret: <NAME>` (a `use: run` binding) for `file`. */
export const CodeRunCredentialSchema = RunCredentialSchema.omit({ file: true })
  .extend({ secret: SecretNameSchema })
  .strict();

/** A model key in code: only the name its route matches on; the key file is a `use: model` binding. */
const CodeModelKeySchema = z.object({ secretRef: SecretRefSchema }).strict();

export const CodeDeploySchema = z
  .object({
    ...DeploySchema.shape,
    sandbox: DeploySchema.shape.sandbox.unwrap().omit({ e2bUrl: true, envdUrl: true, apiKeyPath: true }).nullable(),
    environment: z.enum(['production', 'pilot', 'local']).optional(),
    spikeS3: z.object({ settingsMayLoadMidRun: z.boolean().optional() }).strict().optional(),
    modelKey: CodeModelKeySchema.optional(),
    openrouterKey: CodeModelKeySchema.optional(),
    credentials: z
      .array(z.union([CodeRunCredentialSchema, ClientSecretSchema, TokenSecretSchema]))
      .max(64)
      .optional(),
  })
  .strict();
export type CodeDeploy = z.infer<typeof CodeDeploySchema>;
