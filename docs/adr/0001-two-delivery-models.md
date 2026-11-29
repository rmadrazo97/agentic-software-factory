# ADR-0001: Offer two delivery models on one Factory Core

- **Status:** Accepted
- **Date:** 2026-11-29

## Context
Clients range from startups to enterprises. Some want software delivered; others (especially enterprises and regulated organizations) want the capability inside their own environment.

## Decision
Offer two service lines:
- **Line A, Managed Delivery:** we operate the factory (multi-tenant) and deliver software.
- **Line B, Factory Enablement:** we install and calibrate the factory in the client's environment (single-tenant).

Both lines run the **same Factory Core artifact**. They differ only in deployment topology, tenancy configuration, and adapter selection.

## Consequences
- The Core must be portable: no hardcoded infrastructure, and all externals go through adapters.
- Multi-tenancy (isolation of sandboxes, credentials, traces, budgets) is a first-class Core concern.
- Learning shared across clients must be sanitized and flow only through pack updates.
- Line B is likely sequenced after Line A has proven the Core (see 01-vision §8).
