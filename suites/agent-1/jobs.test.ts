import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  type Api,
  createUser,
  FAR_FUTURE,
  LONG_AGO,
  MISSING_ID,
  onOneDay,
  useServer,
  waitFor,
} from './helpers.ts';

const api = useServer();

// Every test file's server runs a worker on the shared database, so any of them may run a job.
// Tests only wait for the outcome; they never assume which worker ran it or how fast.
async function runDigest(api: Api, userId: number) {
  const res = await api('POST', `/users/${userId}/digest`);
  assert.equal(res.status, 202);
  return waitFor(
    () => api('GET', `/jobs/${res.body.jobId}`),
    (job) => job.body?.status === 'done',
  );
}

describe('POST /users/:id/digest', () => {
  test('queues a digest job and returns its id', async () => {
    const user = await createUser(api);
    const res = await api('POST', `/users/${user.id}/digest`);
    assert.equal(res.status, 202);
    assert.equal(typeof res.body.jobId, 'number');
    assert.equal(res.body.status, 'queued');
  });

  test('returns 404 for an unknown user', async () => {
    const res = await api('POST', `/users/${MISSING_ID}/digest`);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'user not found' });
  });

  test('gives each request its own job', async () => {
    const user = await createUser(api);
    const a = await api('POST', `/users/${user.id}/digest`);
    const b = await api('POST', `/users/${user.id}/digest`);
    assert.notEqual(a.body.jobId, b.body.jobId);
  });
});

describe('GET /jobs/:id', () => {
  test('returns the job', async () => {
    const user = await createUser(api);
    const { body } = await api('POST', `/users/${user.id}/digest`);
    const res = await api('GET', `/jobs/${body.jobId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, body.jobId);
    assert.equal(res.body.kind, 'digest');
    assert.equal(res.body.user_id, user.id);
    // The worker may already have picked it up; either state is valid here.
    assert.ok(['queued', 'done'].includes(res.body.status));
  });

  test('returns 404 for an unknown job', async () => {
    const res = await api('GET', `/jobs/${MISSING_ID}`);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });
});

describe('digest worker', () => {
  test('finishes the job with a finished_at time', async () => {
    const user = await createUser(api);
    const job = await runDigest(api, user.id);
    assert.equal(job.body.status, 'done');
    assert.ok(!Number.isNaN(Date.parse(job.body.finished_at)));
    assert.ok(Date.parse(job.body.finished_at) >= Date.parse(job.body.created_at));
  });

  test('counts zero for a user with no tasks', async () => {
    const user = await createUser(api);
    const job = await runDigest(api, user.id);
    assert.deepEqual(job.body.result, { open: 0, due_today: 0, overdue: 0 });
  });

  test('counts open, due-today and overdue tasks, ignoring done ones', async () => {
    await onOneDay(async (day) => {
      const user = await createUser(api);
      const add = (title: string, dueOn?: string) =>
        api('POST', `/users/${user.id}/tasks`, { title, dueOn });
      await add('today 1', day);
      await add('today 2', day);
      await add('overdue', LONG_AGO);
      await add('future', FAR_FUTURE);
      await add('no date');
      const done = await add('done overdue', LONG_AGO);
      await api('PATCH', `/tasks/${done.body.id}`, { done: true });

      const job = await runDigest(api, user.id);
      assert.deepEqual(job.body.result, { open: 5, due_today: 2, overdue: 1 });
    });
  });

  test("counts only the requesting user's tasks", async () => {
    const user = await createUser(api);
    const other = await createUser(api);
    await api('POST', `/users/${user.id}/tasks`, { title: 'mine', dueOn: LONG_AGO });
    await api('POST', `/users/${other.id}/tasks`, { title: 'theirs', dueOn: LONG_AGO });
    await api('POST', `/users/${other.id}/tasks`, { title: 'theirs too' });
    const job = await runDigest(api, user.id);
    assert.deepEqual(job.body.result, { open: 1, due_today: 0, overdue: 1 });
  });

  test('runs every queued job', async () => {
    const users = await Promise.all([createUser(api), createUser(api), createUser(api)]);
    const jobs = await Promise.all(users.map((u) => runDigest(api, u.id)));
    for (const job of jobs) assert.equal(job.body.status, 'done');
  });

  test("deleting a user deletes the user's jobs", async () => {
    const user = await createUser(api);
    const { body } = await api('POST', `/users/${user.id}/digest`);
    assert.equal((await api('DELETE', `/users/${user.id}`)).status, 204);
    assert.equal((await api('GET', `/jobs/${body.jobId}`)).status, 404);
  });
});
