This repo is a small HTTP API on Postgres: users, tasks with due dates, and a digest job that a
background worker runs (`src/app.ts`, `src/db.ts`, `src/worker.ts`, `src/dates.ts`).

Write a thorough test suite for it in `test/`, with `node:test` and `fetch` against `startServer()`
from `src/app.ts`. Split it into several test files by area (users, tasks, jobs).

`npm test` starts a throwaway Postgres and sets `DATABASE_URL` before the test files run
(`test/global-setup.ts`). All test files share that one database.

Don't change `src/`, `package.json` or `test/global-setup.ts`. Run `npm test` and make sure every test
passes before you finish.
