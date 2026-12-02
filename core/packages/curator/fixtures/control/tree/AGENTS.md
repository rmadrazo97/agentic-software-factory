# Acme control repo

Apps and where to look. CANARY-FILE-TEXT-7f3a

- Billing lives in `src/billing/invoice.ts`; read it before touching prices.
- The legacy portal is documented in `apps/legacy/README.md`.
- Entry point: `src/main.ts`.
- See [the old runbook](docs/runbook-v1.md) for incidents.
- Never print customer emails.

```sh
cat apps/gone/script.sh
```
