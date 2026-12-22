# flaky-tests

[![ci](https://github.com/fullstack-school/flaky-tests/actions/workflows/ci.yml/badge.svg)](https://github.com/fullstack-school/flaky-tests/actions/workflows/ci.yml) [![Node 24.7+](https://img.shields.io/badge/node-24.7%2B-2f6f4f)](https://nodejs.org) [![Article](https://img.shields.io/badge/article-fullstack.school-2f6f4f)](https://fullstack.school/fix-flaky-tests/) [![Open in Codespaces](https://img.shields.io/badge/open_in-Codespaces-24292f?logo=github&logoColor=white)](https://codespaces.new/fullstack-school/flaky-tests)

Nine test suites Claude Code wrote for one small Postgres API, each run 250 times in five ways, with every failure logged and sorted by the way of running that caused it.

<!-- run compare -->
```console
$ node scripts/report.ts | head -16
Runs that failed, per suite and mode
suite                 tests  written   shuffled  serial    load      clock
agent-1               47     0/50      0/50      0/50      0/50      0/50
agent-2               45     0/50      0/50      0/50      0/50      0/50
agent-3               43     1/50      0/50      0/50      0/50      0/50
agent-4               31     0/50      0/50      0/50      0/50      0/50
agent-5               23     0/50      0/50      0/50      0/50      0/50
agent-6               21     0/50      0/50      0/50      0/50      0/50
agent-7               19     0/50      47/50     0/50      0/50      0/50
agent-8               17     0/50      39/50     0/50      0/50      15/50
agent-9               17     0/50      45/50     0/50      0/50      0/50
fixed                 5      0/50      0/50      0/50      0/50      0/50
fixed-plus-new-files  19     0/50      0/50      0/50      0/50      0/50
seed                  5      0/50      46/50     0/50      0/50      15/50
seed-plus-new-files   19     50/50     50/50     50/50     41/50     50/50
```

## What it shows

From the article [How to fix flaky tests: what rerunning an agent's suite found](https://fullstack.school/fix-flaky-tests/):

- The six suites Opus 5.5 wrote from scratch (`agent-1` to `agent-6`, two prompts) failed 1 of 1,500 runs. That one failure was a bug in the app: the worker stamped `finished_at` with `now()`, the start of its transaction, which can be earlier than the job's `created_at`.
- Asked to add tests "in the same style" as an order-dependent file (`seed`), all three agents fixed its shared-data and sleep problems but kept its tests depending on each other: 39 to 47 of 50 shuffled runs failed.
- The seeded file passed all 50 runs as written. Only shuffling (46 of 50) and moving the clock (15 of 50) made it fail. Next to two new test files, its exact row count failed every run.

## Run it

```bash
git clone https://github.com/fullstack-school/flaky-tests.git && cd flaky-tests
npm install
npm test                                   # the repo's own tests, on a throwaway Postgres
node scripts/report.ts                     # the table above, from the logs in logs/
node scripts/rerun.ts --suites suites/seed --runs 10 --modes shuffled   # rerun one suite yourself
```

## Use it in your project

Copy `scripts/rerun.ts`, `scripts/reporter.mjs` and `scripts/clock.ts`, change the test command in `runOnce` to yours, and add the pre-merge job. It reruns the whole suite, because a new file is often what breaks an old test:

<!-- include: .github/workflows/flaky-check.yml#rerun -->
```yaml
- name: Run the suite 20 times in each of four ways
  run: >
    node scripts/rerun.ts --suites test --runs 20
    --modes as-written,shuffled,cpu-load,moved-clock --out "$RUNNER_TEMP/rerun"
```

## How it works

| File | What it does |
|---|---|
| `src/app.ts`, `src/worker.ts`, `src/db.ts` | The API: users, tasks with due dates, a digest job a polling worker runs |
| `test/global-setup.ts` | Starts one throwaway Postgres per `npm test`; every test file shares it |
| `prompts/` | The exact prompts each agent run got |
| `suites/agent-N/` | What each `claude -p` run wrote; `agent-runs/agent-N.json` is its own summary |
| `seed/users.test.ts` | The order-dependent file agents 7 to 9 were asked to copy the style of |
| `scripts/rerun.ts` | Runs suites N times per mode, one fresh database per run, and logs every test |
| `scripts/clock.ts` | Moves `Date` to a chosen instant for the moved-clock mode |
| `logs/` | Every run's results, one JSON line per run |

The five modes:

<!-- include: scripts/rerun.ts#modes -->
```ts
// How each mode changes the run. Everything else is `npm test` as the agent ran it.
const DAY_MS = 24 * 60 * 60 * 1000;
function modeArgs(mode: string, i: number): { args: string[]; env: Record<string, string> } {
  switch (mode) {
    case 'as-written': // node runs test files in parallel by default
      return { args: [], env: {} };
    case 'shuffled': // file order and test order within each file, new seed every run
      return { args: ['--test-randomize'], env: {} };
    case 'one-file-at-a-time':
      return { args: ['--test-concurrency=1'], env: {} };
    case 'cpu-load': // as written, while one busy loop per core runs beside it
      return { args: [], env: {} };
    case 'moved-clock': {
      // 50 start times spread over one day, alternating a zone west and east of UTC
      const at = new Date(Date.UTC(2026, 11, 22) + Math.floor((i * DAY_MS) / runs));
      const tz = i % 2 === 0 ? 'America/New_York' : 'Asia/Tokyo';
      return {
        args: [],
        env: {
          NODE_OPTIONS: `--import=${join(root, 'scripts/clock.ts')}`,
          FAKE_NOW: at.toISOString(),
          TZ: tz,
        },
      };
    }
    default:
      throw new Error(`unknown mode ${mode}`);
  }
}
```

## What the tests prove

- `test/finished-at.test.ts`: the race behind agent-3's one failure, made to happen every time: with `now()` the job finishes before it was created; with `clock_timestamp()` it can't.
- `test/users.test.ts`: the seeded file with each cause fixed. It passed all 250 runs alone and all 250 beside two other files (`fixed`, `fixed-plus-new-files`).

## Limits

One model (Opus 5.5), nine agent runs, one small API and 50 runs per mode on one 8-vCPU machine. A 1-in-50 flake can hide in 50 runs. The CPU-load mode never broke the seeded file's 400 ms sleep here; a slower CI runner might. The agent runs went through Claude Code's CLI, which also made side calls to Haiku 4.5.

MIT licence. Questions and corrections: [open an issue](https://github.com/fullstack-school/flaky-tests/issues).
