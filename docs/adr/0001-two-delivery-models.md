# ADR-0001: Offer two delivery models on one Factory Core

- **Status:** Accepted
- **Date:** 2026-11-29
- **Note (2026-11-29):** Line A reworded from "multi-tenant" to one VM per client; see the [decision log](../decisions/README.md), round 2, item 16.

## Context
Clients range from startups to enterprises. Some want software delivered; others (especially enterprises and regulated organizations) want the capability inside their own environment.

## Decision
Offer two service lines:
- **Line A, Managed Delivery:** we operate one factory per client, each on its own VM (or namespace set), and deliver software.
- **Line B, Factory Enablement:** we install and calibrate the factory in the client's environment (single-tenant).

Both lines run the **same Factory Core artifact**. They differ only in deployment topology, who operates it, and adapter selection.

## Consequences
- The Core must be portable: no hardcoded infrastructure, and all externals go through adapters.
- Tenancy is the deployment boundary: each client's sandboxes, credentials, traces and budgets live in its own VM (or namespace set), so the Core needs no tenancy code. Pooling is deferred.
- Learning shared across clients must be sanitized and flow only through pack updates.
- Line B is likely sequenced after Line A has proven the Core (see 01-vision §8).
