# Support Operations Console

An AI agent triages e-commerce support requests (refunds, cancellations, replacements) with a real tool-calling
loop. Anything risky is escalated to a human reviewer, and every money-moving action is guarded in application code
and in PostgreSQL — never by the prompt alone.

- Architecture (evaluator summary): [ARCHITECTURE.md](ARCHITECTURE.md)
- Full specification: [planning/DESIGN.md](planning/DESIGN.md)


## Requirements

- Node.js ≥ 20.11
- Docker Desktop (PostgreSQL 17 via `docker compose`)

## Run locally

```powershell
copy .env.example .env          # then set POSTGRES_PASSWORD and matching DATABASE_URL
docker compose up -d db
npm install
npm run dev                     # http://localhost:3000
```

> **Port note:** the database is published on host port **5433** (not 5432) so it never collides with a
> PostgreSQL already installed on the machine. Change `DB_PORT` and both URLs in `.env` together if needed.

## Run the full stack in Docker

```powershell
docker compose up --build -d     # db → migrate (one-shot) → web + worker
docker compose logs -f worker
```
Open http://localhost:3000. Stop `npm run dev` first (both use port 3000) — or set `WEB_PORT=3001`.
Don't run `npm run build` while `npm run dev` is running: they share the `.next` folder.

## Quality checks

Git hooks run automatically after `npm install` (husky):
- **pre-commit** — ESLint + Prettier on staged files, then a full typecheck.
- **pre-push** — `npm run check` (lint, typecheck, all tests; needs `docker compose up -d db`).

Manual:

```powershell
npm run check                   # lint + typecheck + tests
```

## Project layout

| Path         | Purpose                                                                 |
| ------------ | ----------------------------------------------------------------------- |
| `src/app`    | Next.js pages and API route handlers (thin)                             |
| `src/server` | Server-only code: env, database, domain (policy, executor), agent, jobs |
| `tests`      | Unit, integration and concurrency tests                                 |
| `docker`     | Container and database init files                                       |
| `planning`   | Design documents and working plan                                       |
