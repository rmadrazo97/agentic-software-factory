// The `Redactor` contract on the built-in default (V1x contracts design D1): absent
// `DeployConfig.redactor`, every field gets `maskRedactor`, which must pass the suite unchanged.
import { maskRedactor } from '@asf/api';
import { redactorContract } from './redactor.js';

redactorContract('mask (default)', async () => ({ redactor: maskRedactor, field: 'request.text' }));
