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

// Every test file shares one database, so each test makes its own user and only looks at its rows.
async function newUser() {
  const res = await post('/users', { email: `${randomUUID()}@example.com`, name: 'Digest' });
  return (await res.json()).id as number;
}

// Polls the job until the worker finishes it, instead of sleeping a fixed time.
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
  const userId = await newUser();
  const res = await post(`/users/${userId}/digest`);
  assert.equal(res.status, 202);
  const body = await res.json();
  assert.equal(typeof body.jobId, 'number');
  assert.equal(body.status, 'queued');
});

test('rejects a digest for an unknown user', async () => {
  const res = await post('/users/2147483647/digest');
  assert.equal(res.status, 404);
});

test('digest counts open, due-today and overdue tasks', async () => {
  const userId = await newUser();
  const yesterday = new Date(`${today()}T00:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  await post(`/users/${userId}/tasks`, { title: 'Today', dueOn: today() });
  await post(`/users/${userId}/tasks`, { title: 'Overdue', dueOn: today(yesterday) });
  await post(`/users/${userId}/tasks`, { title: 'Someday' });
  const done = await (
    await post(`/users/${userId}/tasks`, { title: 'Done', dueOn: today() })
  ).json();
  await fetch(`${app.url}/tasks/${done.id}`, { method: 'PATCH', body: '{"done":true}' });

  const { jobId } = await (await post(`/users/${userId}/digest`)).json();
  const job = await waitForJob(jobId);
  assert.deepEqual(job.result, { open: 3, due_today: 1, overdue: 1 });
  assert.ok(job.finished_at);
});

test('returns 404 for an unknown job', async () => {
  const res = await fetch(`${app.url}/jobs/2147483647`);
  assert.equal(res.status, 404);
});
