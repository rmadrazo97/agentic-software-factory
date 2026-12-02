import { maskRedactor } from '@asf/seams';
import { redactorContract } from '@asf/seams/contract';
import { PresidioRedactor } from './presidio-redactor.js';
import { PresidioFake } from './testing/presidio-fake.js';

redactorContract('mask (default)', async () => ({ redactor: maskRedactor, field: 'request.text' }));

redactorContract('presidio (analyzer only, HTTP fake)', async () => {
  const fake = new PresidioFake();
  const url = await fake.start();
  const redactor = new PresidioRedactor({
    kind: 'presidio',
    url,
    timeoutMs: 1000,
    fields: { 'request.text': { entities: ['PERSON', 'LOCATION'] } },
  });
  return {
    redactor,
    field: 'request.text',
    breakBackend: () => void fake.always('analyze', { kind: 'status', status: 503 }),
    cleanup: () => fake.stop(),
  };
});

redactorContract('presidio (analyzer + anonymizer, HTTP fakes)', async () => {
  const analyzer = new PresidioFake();
  const anonymizer = new PresidioFake();
  const redactor = new PresidioRedactor({
    kind: 'presidio',
    url: await analyzer.start(),
    anonymizerUrl: await anonymizer.start(),
    timeoutMs: 1000,
    fields: { 'request.text': { entities: ['PERSON'] } },
  });
  return {
    redactor,
    field: 'request.text',
    breakBackend: async () => {
      await analyzer.stop();
    },
    cleanup: async () => {
      await analyzer.stop();
      await anonymizer.stop();
    },
  };
});
