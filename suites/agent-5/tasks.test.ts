import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { today } from '../src/dates.ts';
import { uniqueEmail, useServer } from './helpers.ts';

const { request } = useServer();

// Dates far from today, so the filters give the same answer whenever the suite runs.
const PAST = '2000-01-01';
const FUTURE = '2999-12-31';

async function createUser(): Promise<number> {
  const res = await request('POST', '/users', { email: uniqueEmail(), name: 'Ada' });
  return res.body.id;
}

function titles(tasks: { title: string }[]): string[] {
  return tasks.map((t) => t.title).sort();
}

describe('tasks', () => {
  it('creates a task for a user', async () => {
    const userId = await createUser();
    const res = await request('POST', `/users/${userId}/tasks`, { title: 'Write', dueOn: FUTURE });
    assert.equal(res.status, 201);
    assert.equal(res.body.user_id, userId);
    assert.equal(res.body.title, 'Write');
    assert.equal(res.body.done, false);
  });

  it('rejects a task without a title', async () => {
    const userId = await createUser();
    assert.equal((await request('POST', `/users/${userId}/tasks`, {})).status, 400);
  });

  it('returns 404 when creating a task for a missing user', async () => {
    const res = await request('POST', '/users/2147483647/tasks', { title: 'Write' });
    assert.equal(res.status, 404);
  });

  it("lists only the user's own tasks", async () => {
    const a = await createUser();
    const b = await createUser();
    await request('POST', `/users/${a}/tasks`, { title: 'mine' });
    await request('POST', `/users/${b}/tasks`, { title: 'theirs' });
    const res = await request('GET', `/users/${a}/tasks`);
    assert.equal(res.status, 200);
    assert.deepEqual(titles(res.body), ['mine']);
  });

  it('filters overdue tasks, leaving out done and future ones', async () => {
    const userId = await createUser();
    await request('POST', `/users/${userId}/tasks`, { title: 'late', dueOn: PAST });
    await request('POST', `/users/${userId}/tasks`, { title: 'later', dueOn: FUTURE });
    await request('POST', `/users/${userId}/tasks`, { title: 'undated' });
    const { body: done } = await request('POST', `/users/${userId}/tasks`, {
      title: 'late but done',
      dueOn: PAST,
    });
    await request('PATCH', `/tasks/${done.id}`, { done: true });
    const res = await request('GET', `/users/${userId}/tasks?due=overdue`);
    assert.equal(res.status, 200);
    assert.deepEqual(titles(res.body), ['late']);
  });

  it('filters tasks due today', async () => {
    const userId = await createUser();
    await request('POST', `/users/${userId}/tasks`, { title: 'late', dueOn: PAST });
    await request('POST', `/users/${userId}/tasks`, { title: 'later', dueOn: FUTURE });
    // "Today" is the server's UTC date. If the date rolls over mid-test, try again on the new day
    // rather than fail.
    for (;;) {
      const day = today();
      const { body: task } = await request('POST', `/users/${userId}/tasks`, {
        title: `now ${day}`,
        dueOn: day,
      });
      const res = await request('GET', `/users/${userId}/tasks?due=today`);
      if (today() !== day) {
        await request('PATCH', `/tasks/${task.id}`, { done: true });
        continue;
      }
      assert.equal(res.status, 200);
      assert.deepEqual(titles(res.body), [`now ${day}`]);
      return;
    }
  });

  it('updates a task and keeps fields that are not sent', async () => {
    const userId = await createUser();
    const { body: task } = await request('POST', `/users/${userId}/tasks`, { title: 'Write' });
    const done = await request('PATCH', `/tasks/${task.id}`, { done: true });
    assert.equal(done.status, 200);
    assert.equal(done.body.done, true);
    assert.equal(done.body.title, 'Write');
    const renamed = await request('PATCH', `/tasks/${task.id}`, { title: 'Rewrite' });
    assert.equal(renamed.body.title, 'Rewrite');
    assert.equal(renamed.body.done, true);
  });

  it('returns 404 when updating a missing task', async () => {
    assert.equal((await request('PATCH', '/tasks/2147483647', { done: true })).status, 404);
  });

  it("deletes a user's tasks with the user", async () => {
    const userId = await createUser();
    await request('POST', `/users/${userId}/tasks`, { title: 'Write' });
    await request('DELETE', `/users/${userId}`);
    const res = await request('GET', `/users/${userId}/tasks`);
    assert.deepEqual(res.body, []);
  });
});
