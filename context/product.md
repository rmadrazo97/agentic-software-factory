# Product: what the factory does, and what to check when it changes

You ask for a software change in plain words, and the factory plans it, builds it, tests it and hands it to a person to decide on.

## Who it is for
- **Today:** a proof of concept on the owner's own machine, for the owner's own repositories. Local mode refuses to start for client work.
- **The plan:** a paid service, first for small technical teams. Offers and prices are in the vision.

Sources: `docs/getting-started/README.md` (local mode), `docs/01-vision.md` (sections 1, 2 and 5).

## What people rely on
- They keep their own tools. The command line, MCP, chat and the web console are doors to one service, and none of them is the product.
- The change arrives as a normal pull request on GitHub, with what was checked written on it.
- By design, the customer holds the code, the settings and the accounts, and can stop without us.

Sources: `docs/adr/0003-doors-not-a-harness.md`, `docs/getting-started/04-first-request.md`, `docs/01-vision.md` (summary).

## Check this when you change it
- **Accepting, publishing, merging or request text:** read `context/security.md` first.
- **Instructions for agents (`packs/`):** merging them changes nothing for a factory that is already running. It reads the version its settings pin until a person moves that pin. Source: `docs/getting-started/05-daily-use.md` ("A new core pack version").
- **The web console:** it lives in its own repository, so a green check here doesn't show that it still works. Source: `docs/console-v2/kickoff.md`.
