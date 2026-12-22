import type { PoolClient } from 'pg';
import { pool } from './db.ts';

// #region finishJob
// now() is the time the transaction started, and the worker's transaction can start before the
// job's INSERT commits. clock_timestamp() is the time of this statement, so it can't come out
// earlier than the job's created_at.
export async function finishJob(client: PoolClient, id: number, result: unknown): Promise<void> {
  await client.query(
    `UPDATE jobs SET status = 'done', result = $2, finished_at = clock_timestamp() WHERE id = $1`,
    [id, result],
  );
}
// #endregion

// The digest job: counts a user's open, due-today and overdue tasks.
// A real worker would send an email; this one takes about 100 ms of "work".
async function runOne(): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, user_id FROM jobs WHERE status = 'queued'
       ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`,
    );
    if (rows.length === 0) {
      await client.query('COMMIT');
      return false;
    }
    const job = rows[0];
    const today = new Date().toISOString().slice(0, 10);
    const counts = await client.query(
      `SELECT count(*) FILTER (WHERE NOT done)::int AS open,
              count(*) FILTER (WHERE NOT done AND due_on = $2)::int AS due_today,
              count(*) FILTER (WHERE NOT done AND due_on < $2)::int AS overdue
       FROM tasks WHERE user_id = $1`,
      [job.user_id, today],
    );
    await new Promise((r) => setTimeout(r, 100));
    await finishJob(client, job.id, counts.rows[0]);
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Polls for queued jobs every 250 ms until stopped.
export function startWorker(intervalMs = 250): () => Promise<void> {
  let stopped = false;
  let running: Promise<unknown> = Promise.resolve();
  const timer = setInterval(() => {
    running = running.then(async () => {
      while (!stopped && (await runOne())) {}
    });
  }, intervalMs);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
