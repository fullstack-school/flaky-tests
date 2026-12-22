import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addDays,
  createUser,
  eventually,
  MISSING_ID,
  request,
  useServer,
  withinOneDay,
} from './helpers.ts';

const server = useServer();

describe('digest jobs', () => {
  it('queues a digest and the worker completes it with task counts', async () => {
    const { queued, job } = await withinOneDay(async (day) => {
      const user = await createUser(server.url());
      const tasks = [
        { title: 'today', dueOn: day },
        { title: 'overdue', dueOn: addDays(day, -1) },
        { title: 'future', dueOn: addDays(day, 1) },
        { title: 'undated' },
        { title: 'done', dueOn: addDays(day, -1) },
      ];
      for (const t of tasks) {
        const res = await request(server.url(), 'POST', `/users/${user.id}/tasks`, t);
        assert.equal(res.status, 201);
        if (t.title === 'done') {
          await request(server.url(), 'PATCH', `/tasks/${res.body.id}`, { done: true });
        }
      }
      const queued = await request(server.url(), 'POST', `/users/${user.id}/digest`);
      // Wait for the job to finish, however long the worker takes, rather than sleeping.
      const job = await eventually(async () => {
        const res = await request(server.url(), 'GET', `/jobs/${queued.body.jobId}`);
        return res.body.status === 'done' ? res : undefined;
      });
      return { queued, job };
    });

    assert.equal(queued.status, 202);
    assert.equal(typeof queued.body.jobId, 'number');
    // Any worker can pick the job up the moment it is inserted, so the status in the 202 is
    // whatever it was at insert time: 'queued'.
    assert.equal(queued.body.status, 'queued');
    assert.equal(job.status, 200);
    assert.equal(job.body.kind, 'digest');
    assert.deepEqual(job.body.result, { open: 4, due_today: 1, overdue: 1 });
    assert.ok(job.body.finished_at);
  });

  it('returns 404 for a digest of a missing user', async () => {
    const res = await request(server.url(), 'POST', `/users/${MISSING_ID}/digest`);
    assert.equal(res.status, 404);
  });

  it('returns 404 for a missing job', async () => {
    const res = await request(server.url(), 'GET', `/jobs/${MISSING_ID}`);
    assert.equal(res.status, 404);
  });
});
