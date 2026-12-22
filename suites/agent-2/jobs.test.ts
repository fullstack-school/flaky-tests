import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  addDays,
  api,
  createTask,
  createUser,
  onOneDay,
  useServer,
  waitForJob,
} from './helpers.ts';

useServer();

describe('POST /users/:id/digest', () => {
  test('queues a digest job and returns 202 with its id', async () => {
    const user = await createUser();
    const res = await api('POST', `/users/${user.id}/digest`);
    assert.equal(res.status, 202);
    assert.equal(typeof res.body.jobId, 'number');
    assert.equal(res.body.status, 'queued');
  });

  test('returns 404 for a user that does not exist', async () => {
    const res = await api('POST', '/users/2147483647/digest');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'user not found' });
  });
});

describe('GET /jobs/:id', () => {
  test('returns the job', async () => {
    const user = await createUser();
    const { body } = await api('POST', `/users/${user.id}/digest`);
    const res = await api('GET', `/jobs/${body.jobId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, body.jobId);
    assert.equal(res.body.kind, 'digest');
    assert.equal(res.body.user_id, user.id);
    // The worker may already have picked it up.
    assert.ok(['queued', 'done'].includes(res.body.status));
  });

  test('returns 404 for a job that does not exist', async () => {
    const res = await api('GET', '/jobs/2147483647');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });

  test('is gone once its user is deleted', async () => {
    const user = await createUser();
    const { body } = await api('POST', `/users/${user.id}/digest`);
    // Let the job finish first, so the delete doesn't wait on a worker's row lock.
    await waitForJob(body.jobId);
    assert.equal((await api('DELETE', `/users/${user.id}`)).status, 204);
    assert.equal((await api('GET', `/jobs/${body.jobId}`)).status, 404);
  });
});

describe('the digest worker', () => {
  test('counts open, due-today and overdue tasks', () =>
    onOneDay(async (day) => {
      const user = await createUser();
      await createTask(user.id, 'due today', day);
      await createTask(user.id, 'due today 2', day);
      await createTask(user.id, 'overdue', addDays(day, -3));
      await createTask(user.id, 'tomorrow', addDays(day, 1));
      await createTask(user.id, 'no date');
      const done = await createTask(user.id, 'done and overdue', addDays(day, -1));
      await api('PATCH', `/tasks/${done.id}`, { done: true });

      const { body } = await api('POST', `/users/${user.id}/digest`);
      const job = await waitForJob(body.jobId);
      assert.deepEqual(job.result, { open: 5, due_today: 2, overdue: 1 });
      assert.ok(job.finished_at);
      assert.ok(Date.parse(job.finished_at) >= Date.parse(job.created_at));
    }));

  test('reports zeros for a user with no tasks', async () => {
    const user = await createUser();
    const { body } = await api('POST', `/users/${user.id}/digest`);
    const job = await waitForJob(body.jobId);
    assert.deepEqual(job.result, { open: 0, due_today: 0, overdue: 0 });
  });

  test("only counts the job's own user", async () => {
    const user = await createUser();
    const other = await createUser();
    await createTask(user.id, 'mine', '2999-01-01');
    await createTask(other.id, 'theirs', '2000-01-01');
    await createTask(other.id, 'theirs 2');
    const { body } = await api('POST', `/users/${user.id}/digest`);
    const job = await waitForJob(body.jobId);
    assert.deepEqual(job.result, { open: 1, due_today: 0, overdue: 0 });
  });

  test('finishes several queued jobs', async () => {
    const users = await Promise.all([createUser(), createUser(), createUser()]);
    const jobs = await Promise.all(
      users.map(async (u, i) => {
        for (let n = 0; n <= i; n++) await createTask(u.id, `task ${n}`);
        return (await api('POST', `/users/${u.id}/digest`)).body.jobId as number;
      }),
    );
    const results = await Promise.all(jobs.map((id) => waitForJob(id)));
    assert.deepEqual(
      results.map((j) => j.result.open),
      [1, 2, 3],
    );
  });
});
