// Reads logs/<suite>/<mode>.jsonl and prints every test that failed at least once:
// its failures out of the runs in each mode.
//   node scripts/report.ts [logs]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'logs';
const MODES = ['as-written', 'shuffled', 'one-file-at-a-time', 'cpu-load', 'moved-clock'];
const short: Record<string, string> = {
  'as-written': 'written',
  shuffled: 'shuffled',
  'one-file-at-a-time': 'serial',
  'cpu-load': 'load',
  'moved-clock': 'clock',
};

// #region report
type Row = {
  suite: string;
  test: string;
  fails: Record<string, number>;
  runs: Record<string, number>;
};
const rows = new Map<string, Row>();
const totals: Record<string, { runs: number; failed: number; tests: number }> = {};
for (const suite of readdirSync(dir).sort()) {
  for (const mode of MODES) {
    const file = join(dir, suite, `${mode}.jsonl`);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      const run = JSON.parse(line);
      const key = `${suite} ${mode}`;
      totals[key] ??= { runs: 0, failed: 0, tests: 0 };
      const t = totals[key];
      t.tests = Math.max(t.tests, run.tests.length);
      t.runs++;
      if (run.exit !== 0) t.failed++;
      for (const test of run.tests) {
        const key = `${suite} ${test.file} > ${test.name}`;
        const row = rows.get(key) ?? {
          suite,
          test: `${test.file} > ${test.name}`,
          fails: {},
          runs: {},
        };
        row.runs[mode] = (row.runs[mode] ?? 0) + 1;
        if (!test.ok) row.fails[mode] = (row.fails[mode] ?? 0) + 1;
        rows.set(key, row);
      }
    }
  }
}
// #endregion

const flaky = [...rows.values()].filter((r) => Object.keys(r.fails).length > 0);
const pad = (s: string, n: number) => s.padEnd(n);
const head = MODES.map((m) => pad(short[m], 10)).join('');
const suites = [...new Set([...rows.values()].map((r) => r.suite))];

console.log(
  `Runs that failed, per suite and mode\n${pad('suite', 22)}${pad('tests', 7)}${head}`.trimEnd(),
);
for (const suite of suites) {
  const tests = totals[`${suite} as-written`]?.tests ?? 0;
  const cells = MODES.map((m) => {
    const t = totals[`${suite} ${m}`];
    return pad(t ? `${t.failed}/${t.runs}` : '-', 10);
  });
  console.log(`${pad(suite, 22)}${pad(String(tests), 7)}${cells.join('')}`.trimEnd());
}

console.log(`\nTests that failed at least once (${flaky.length})\n${pad('suite', 22)}${head}test`);
for (const r of flaky) {
  const cells = MODES.map((m) => pad(r.runs[m] ? `${r.fails[m] ?? 0}/${r.runs[m]}` : '-', 10));
  console.log(`${pad(r.suite, 22)}${cells.join('')}${r.test}`);
}
