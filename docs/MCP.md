# MCP (Model Context Protocol) — OD Fun

## Runtime Status
- The OD Fun web application (`src/`) **does not depend on any runtime MCP servers**. All application persistence, caching, authentication, and reporting run directly via PostgreSQL (Prisma) and Redis (`ioredis`).

## Development Tooling Notes
- AI coding assistants working on this repository use standard workspace file/terminal tools (`npm.cmd`, `npx.cmd`, `vitest`, `playwright`) and repository documentation under `docs/`.
- No database credentials or production secrets are exposed via MCP configs.
