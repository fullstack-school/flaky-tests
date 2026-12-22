import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { pool } from '../src/db.ts';
import { finishJob } from '../src/worker.ts';

after(() => pool.end());

// #region race
// The flake agent-3's suite hit in 1 of 50 runs, made to happen every time: the worker's
// transaction starts, then the job is inserted, then the worker finishes it.
async function raceFinish(
  finishSql: (client: import('pg').PoolClient, id: number) => Promise<void>,
) {
  const { rows: users } = await pool.query(
    `INSERT INTO users (email, name) VALUES ($1, 'Race') RETURNING id`,
    [`race-${crypto.randomUUID()}@example.test`],
  );
  const worker = await pool.connect();
  try {
    await worker.query('BEGIN');
    await worker.query('SELECT 1'); // the transaction's now() is fixed from here
    await new Promise((r) => setTimeout(r, 20));
    const { rows } = await pool.query(
      `INSERT INTO jobs (kind, user_id) VALUES ('digest', $1) RETURNING id`,
      [users[0].id],
    );
    await finishSql(worker, rows[0].id);
    await worker.query('COMMIT');
    const job = await pool.query('SELECT created_at, finished_at FROM jobs WHERE id = $1', [
      rows[0].id,
    ]);
    return job.rows[0] as { created_at: Date; finished_at: Date };
  } finally {
    worker.release();
  }
}

test('with now(), a job can finish before it was created', async () => {
  const job = await raceFinish((c, id) =>
    c
      .query(`UPDATE jobs SET status = 'done', finished_at = now() WHERE id = $1`, [id])
      .then(() => {}),
  );
  assert.ok(job.finished_at < job.created_at);
});

test('with clock_timestamp(), finished_at is never before created_at', async () => {
  const job = await raceFinish((c, id) => finishJob(c, id, {}));
  assert.ok(job.finished_at >= job.created_at);
});
// #endregion
