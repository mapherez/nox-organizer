# NoX Organizer

A self-hosted, single-user web app for organizing **projects**, **ideas**, and a
**dependency-aware work queue**. Keep track of what you're working on, what's blocked,
and what's next — with projects and ideas linked together by explicit dependencies.

## Features

- **Work queue** (`/queue`) — items ordered by status: *Ready*, *In progress*, and
  *Blocked* (with the things blocking each item surfaced). Reorder queued items with
  move up/down.
- **Projects** (`/projects`) — create, edit, and update the status of projects.
- **Ideas** (`/ideas`) — capture ideas; link them to projects (or leave them
  standalone). Promote an idea to a project.
- **Item detail** (`/items/[id]`) — full view of any project or idea, including
  descriptions, dependencies, and linked ideas.
- **Dependency-aware readiness** — an item is *Ready* only when all of its
  prerequisites are done; cycles are prevented when adding dependencies.
- **Status workflow** — `backlog → queued → in_progress → done` (plus `dropped`),
  with the transition rules enforced in one place.
- **Theming** — system / light / dark via `next-themes`.
- **Responsive** — desktop sidebar layout, mobile bottom navigation with a FAB.

## Tech stack

| Layer      | Choice                                              |
| ---------- | --------------------------------------------------- |
| Framework  | Next.js 16 (App Router, Partial Prerender)          |
| Language   | TypeScript                                          |
| Styling    | Tailwind CSS v4 + shadcn/ui                         |
| Theming    | next-themes                                         |
| Database   | SQLite (file) via Prisma 7 + better-sqlite3         |
| Forms      | react-hook-form + zod                               |
| Deployment | Docker + docker-compose                             |

## Getting started (local dev)

```bash
npm install
cp .env.example .env
npx prisma migrate deploy   # creates data/nox.db
npm run dev
```

Open <http://localhost:3000> — `/` redirects to the work queue at `/queue`.

The database lives at `data/nox.db` (gitignored). Reset it by deleting the file and
re-running `npx prisma migrate deploy`.

**Environment variables** (see `.env.example`):

| Variable       | Default             | Description                    |
| -------------- | ------------------- | ------------------------------ |
| `DATABASE_URL` | `file:./data/nox.db` | SQLite file location (relative to the app). |

## Scripts

| Script                    | What it does                                          |
| ------------------------- | ----------------------------------------------------- |
| `npm run dev`             | Dev server (Turbopack) on :3000                        |
| `npm run build`           | Production build                                       |
| `npm run start`           | Serve the production build                             |
| `npm run lint`            | ESLint                                                 |
| `npm run test:domain`     | Unit tests for the pure domain logic (transitions, cycle detection, ready/blocked, ordering) |
| `npm run test:e2e`        | Playwright smoke test covering the acceptance criteria (needs the dev server running and a fresh DB) |
| `npm run db:deploy`       | Apply database migrations (`prisma migrate deploy`)    |

> **Test data:** `scripts/e2e-regressions.ts`, `scripts/e2e-ui-regressions.ts` and
> `scripts/e2e-concurrency.ts`, `scripts/e2e-queue-concurrency.ts` and
> `scripts/e2e-status-concurrency.ts` require a
> fresh, disposable SQLite database. Start
> the dev server with `DATABASE_URL` pointing to that test file; never run these
> suites against the real `data/nox.db`.

## GitHub Actions

Two workflows in `.github/workflows/`:

- **CI** (`ci.yml`) — runs automatically on every push to `main` and on pull
  requests: lint, type-check, domain tests, production build, and the Playwright
  e2e smoke test against a fresh database.
- **Docker release** (`docker-release.yml`) — run manually from the
  [Actions tab](https://github.com/mapherez/nox-organizer/actions/workflows/docker-release.yml)
  ("Docker release" → "Run workflow"). Builds the image and pushes it to
  [GHCR](https://ghcr.io) as `ghcr.io/mapherez/nox-organizer`, tagged `latest`
  and with the git SHA (plus an optional version tag from the workflow input).
  No secrets are needed — the default `GITHUB_TOKEN` has `packages: write`.

To run the released image:

```bash
docker pull ghcr.io/mapherez/nox-organizer:latest
docker run -d -p 3000:3000 --name nox-organizer -v nox-data:/data ghcr.io/mapherez/nox-organizer:latest
```

## Docker

The container builds the Next.js app and runs migrations on start. Data is stored in
a named volume so it survives container rebuilds.

```bash
docker compose up -d --build
```

Then open <http://localhost:3000>.

- Database file: `/data/nox.db` inside the `nox-data` volume.
- To reset all data: `docker compose down -v && docker compose up -d`.

## Project layout

```
app/
  queue/          Work queue view
  projects/       Projects view
  ideas/          Ideas view
  items/[id]/     Item detail view
  layout.tsx      App shell: sidebar (desktop) / bottom nav (mobile)
components/       UI components (forms, dialogs, queue cards, etc.)
lib/
  domain/         Pure, tested domain logic (status rules, dependencies, queue)
  actions/        Server actions
  db/             Prisma client + queries
prisma/           Schema + migrations
scripts/          Domain tests, e2e smoke test, Docker entrypoint
```

## Design notes

- **Partial Prerender**: pages are a static shell plus streamed database data
  (Suspense boundaries), so navigation is instant and the DB is only touched for
  the dynamic parts.
- **Optimistic UI**: actions use `React.useOptimistic`; the server re-render
  reconciles, and failed actions revert.
- **Single source of truth**: status transition rules and dependency cycle
  detection live in `lib/domain/` and are unit-tested.
