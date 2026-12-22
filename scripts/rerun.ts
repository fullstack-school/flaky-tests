// Runs one or more test suites N times in each run mode and writes every result to logs/.
//   node scripts/rerun.ts --suites suites/agent-1,suites/agent-2 --modes as-written,shuffled --runs 50
// Each run gets its own throwaway Postgres (test/global-setup.ts). Suites in one call run side by side.
import { spawn } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const { values } = parseArgs({
  options: {
    suites: { type: 'string' },
    modes: {
      type: 'string',
      default: 'as-written,shuffled,one-file-at-a-time,cpu-load,moved-clock',
    },
    runs: { type: 'string', default: '50' },
    out: { type: 'string', default: 'logs' },
    files: { type: 'string' },
  },
});
const suites = (values.suites ?? '').split(',').filter(Boolean);
const modes = values.modes.split(',');
const runs = Number(values.runs);

// #region modes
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
// #endregion

function workdir(suite: string): string {
  const dir = mkdtempSync(join(tmpdir(), `rerun-${basename(suite)}-`));
  cpSync(join(root, 'src'), join(dir, 'src'), { recursive: true });
  cpSync(join(root, suite), join(dir, 'test'), { recursive: true });
  cpSync(join(root, 'test/global-setup.ts'), join(dir, 'test/global-setup.ts'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  return dir;
}

function runOnce(dir: string, mode: string, i: number) {
  const { args, env } = modeArgs(mode, i);
  const cmd = [
    ...args,
    '--test',
    '--test-global-setup=test/global-setup.ts',
    '--test-reporter',
    join(root, 'scripts/reporter.mjs'),
    '--test-timeout=60000',
    ...(values.files
      ? values.files.split(',').map((f) => `test/${basename(f)}`)
      : ['test/**/*.test.ts']),
  ];
  const started = Date.now();
  return new Promise<Record<string, unknown>>((done) => {
    const child = spawn(process.execPath, cmd, { cwd: dir, env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => {
      out += c;
    });
    child.stderr.on('data', (c) => {
      err += c;
    });
    const killer = setTimeout(() => child.kill('SIGKILL'), 180_000);
    child.on('close', (code) => {
      clearTimeout(killer);
      const lines = out
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      const seed = lines.find((l) => 'seed' in l)?.seed;
      const tests = lines.filter((l) => 'ok' in l);
      done({
        mode,
        run: i,
        exit: code,
        ms: Date.now() - started,
        seed,
        FAKE_NOW: env.FAKE_NOW,
        TZ: env.TZ,
        tests,
        stderr: code ? err.slice(-2000) : undefined,
      });
    });
  });
}

function burners(): () => void {
  const kids = Array.from({ length: availableParallelism() }, () =>
    spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' }),
  );
  return () => {
    for (const k of kids) k.kill('SIGKILL');
  };
}

for (const mode of modes) {
  const stop = mode === 'cpu-load' ? burners() : () => {};
  await Promise.all(
    suites.map(async (suite) => {
      const dir = workdir(suite);
      const outDir = join(resolve(root, values.out), basename(suite));
      mkdirSync(outDir, { recursive: true });
      const file = join(outDir, `${mode}.jsonl`);
      rmSync(file, { force: true });
      let failedRuns = 0;
      for (let i = 0; i < runs; i++) {
        const r = await runOnce(dir, mode, i);
        if (r.exit !== 0) {
          failedRuns++;
          const failed = (r.tests as { ok: boolean; name: string }[]).filter((t) => !t.ok);
          const how = [
            r.seed && `seed ${r.seed}`,
            r.TZ && `TZ=${r.TZ} FAKE_NOW=${r.FAKE_NOW}`,
          ].filter(Boolean);
          console.log(
            `  ${mode} run ${i + 1} failed ${how.join(' ')}: ${failed.map((t) => t.name).join('; ') || `exit ${r.exit}`}`,
          );
        }
        appendFileSync(file, `${JSON.stringify(r)}\n`);
      }
      console.log(`${basename(suite)} ${mode}: ${failedRuns}/${runs} runs failed`);
      if (failedRuns > 0) process.exitCode = 1;
      rmSync(dir, { recursive: true, force: true });
    }),
  );
  stop();
}
