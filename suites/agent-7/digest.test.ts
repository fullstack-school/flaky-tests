import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

let app: Awaited<ReturnType<typeof startServer>>;

before(async () => {
  app = await startServer();
});

after(async () => {
  await app.close();
  await pool.end();
});

async function post(path: string, body?: unknown) {
  return fetch(app.url + path, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
}

// Every test file shares one database, so each test makes its own user with a unique email.
async function newUser(): Promise<{ id: number }> {
  const res = await post('/users', { email: `${randomUUID()}@example.com`, name: 'Digest' });
  assert.equal(res.status, 201);
  return res.json();
}

// The API's "today" is the UTC date, so build the test dates the same way.
function day(offsetDays: number): string {
  return today(new Date(Date.now() + offsetDays * 86_400_000));
}

// Polls the job until it leaves the queue, instead of sleeping for a guessed amount of time.
// Any test file's worker may pick it up: they all share the database.
async function waitForJob(jobId: number, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await (await fetch(`${app.url}/jobs/${jobId}`)).json();
    if (job.status === 'done') return job;
    if (Date.now() > deadline)
      assert.fail(`job ${jobId} still ${job.status} after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('queues a digest job', async () => {
  const user = await newUser();
  const res = await post(`/users/${user.id}/digest`);
  assert.equal(res.status, 202);
  const body = await res.json();
  assert.equal(typeof body.jobId, 'number');
  assert.equal(body.status, 'queued');
});

test('rejects a digest for a user that does not exist', async () => {
  const res = await post('/users/999999999/digest');
  assert.equal(res.status, 404);
});

test('digest counts open, due-today and overdue tasks', async () => {
  const user = await newUser();
  await post(`/users/${user.id}/tasks`, { title: 'Today', dueOn: day(0) });
  await post(`/users/${user.id}/tasks`, { title: 'Yesterday', dueOn: day(-1) });
  await post(`/users/${user.id}/tasks`, { title: 'Last week', dueOn: day(-7) });
  await post(`/users/${user.id}/tasks`, { title: 'Tomorrow', dueOn: day(1) });
  await post(`/users/${user.id}/tasks`, { title: 'No date' });
  const done = await (
    await post(`/users/${user.id}/tasks`, { title: 'Done', dueOn: day(0) })
  ).json();
  await fetch(`${app.url}/tasks/${done.id}`, { method: 'PATCH', body: '{"done":true}' });

  const { jobId } = await (await post(`/users/${user.id}/digest`)).json();
  const job = await waitForJob(jobId);
  assert.equal(job.kind, 'digest');
  assert.equal(job.user_id, user.id);
  assert.deepEqual(job.result, { open: 5, due_today: 1, overdue: 2 });
  assert.ok(job.finished_at);
});

test('digest for a user with no tasks is all zeros', async () => {
  const user = await newUser();
  const { jobId } = await (await post(`/users/${user.id}/digest`)).json();
  const job = await waitForJob(jobId);
  assert.deepEqual(job.result, { open: 0, due_today: 0, overdue: 0 });
});

test('returns 404 for a job that does not exist', async () => {
  const res = await fetch(`${app.url}/jobs/999999999`);
  assert.equal(res.status, 404);
});
