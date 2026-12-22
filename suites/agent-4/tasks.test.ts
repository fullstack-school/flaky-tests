import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  createUser,
  FAR_FUTURE,
  LONG_AGO,
  missingUserId,
  onSameDay,
  useServer,
} from './helpers.ts';

const api = useServer();

async function createTask(userId: number, body: object): Promise<any> {
  const res = await api('POST', `/users/${userId}/tasks`, body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

const titles = (tasks: any[]) => tasks.map((t) => t.title).sort();

describe('POST /users/:id/tasks', () => {
  test('creates an open task with a due date', async () => {
    const user = await createUser(api);
    const task = await createTask(user.id, { title: 'Write tests', dueOn: FAR_FUTURE });
    assert.equal(task.user_id, user.id);
    assert.equal(task.title, 'Write tests');
    assert.equal(task.done, false);
    assert.ok(task.due_on);
  });

  test('creates a task without a due date', async () => {
    const user = await createUser(api);
    const task = await createTask(user.id, { title: 'Someday' });
    assert.equal(task.due_on, null);
  });

  test('rejects a missing title with 400', async () => {
    const user = await createUser(api);
    const res = await api('POST', `/users/${user.id}/tasks`, { dueOn: FAR_FUTURE });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'title is required');
  });

  test('returns 404 for an unknown user', async () => {
    const res = await api('POST', `/users/${await missingUserId(api)}/tasks`, { title: 'x' });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'user not found');
  });
});

describe('GET /users/:id/tasks', () => {
  test("lists only that user's tasks", async () => {
    const alice = await createUser(api, 'Alice');
    const bob = await createUser(api, 'Bob');
    await createTask(alice.id, { title: 'a1' });
    await createTask(alice.id, { title: 'a2' });
    await createTask(bob.id, { title: 'b1' });
    const res = await api('GET', `/users/${alice.id}/tasks`);
    assert.equal(res.status, 200);
    assert.deepEqual(titles(res.body), ['a1', 'a2']);
  });

  test('returns an empty list for a user with no tasks', async () => {
    const user = await createUser(api);
    const res = await api('GET', `/users/${user.id}/tasks`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });

  test('?due=overdue returns open tasks due before today', async () => {
    const user = await createUser(api);
    await createTask(user.id, { title: 'late', dueOn: LONG_AGO });
    const done = await createTask(user.id, { title: 'late but done', dueOn: LONG_AGO });
    await api('PATCH', `/tasks/${done.id}`, { done: true });
    await createTask(user.id, { title: 'later', dueOn: FAR_FUTURE });
    await createTask(user.id, { title: 'no date' });
    const res = await api('GET', `/users/${user.id}/tasks?due=overdue`);
    assert.equal(res.status, 200);
    assert.deepEqual(titles(res.body), ['late']);
  });

  test('?due=today returns open tasks due today', async () => {
    const user = await createUser(api);
    await createTask(user.id, { title: 'late', dueOn: LONG_AGO });
    await createTask(user.id, { title: 'later', dueOn: FAR_FUTURE });
    // "today" is the server's UTC date. If the date rolls over mid-test, redo it with the new date.
    const res = await onSameDay(async (day) => {
      await createTask(user.id, { title: `today ${day}`, dueOn: day });
      const done = await createTask(user.id, { title: `done ${day}`, dueOn: day });
      await api('PATCH', `/tasks/${done.id}`, { done: true });
      return { day, res: await api('GET', `/users/${user.id}/tasks?due=today`) };
    });
    assert.equal(res.res.status, 200);
    assert.deepEqual(titles(res.res.body), [`today ${res.day}`]);
  });

  test('an unknown ?due value returns every task', async () => {
    const user = await createUser(api);
    await createTask(user.id, { title: 'late', dueOn: LONG_AGO });
    await createTask(user.id, { title: 'later', dueOn: FAR_FUTURE });
    const res = await api('GET', `/users/${user.id}/tasks?due=whenever`);
    assert.deepEqual(titles(res.body), ['late', 'later']);
  });
});

describe('PATCH /tasks/:id', () => {
  test('marks a task done and back again', async () => {
    const user = await createUser(api);
    const task = await createTask(user.id, { title: 'flip' });
    let res = await api('PATCH', `/tasks/${task.id}`, { done: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.done, true);
    assert.equal(res.body.title, 'flip');
    res = await api('PATCH', `/tasks/${task.id}`, { done: false });
    assert.equal(res.body.done, false);
  });

  test('renames a task without changing done', async () => {
    const user = await createUser(api);
    const task = await createTask(user.id, { title: 'old' });
    await api('PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api('PATCH', `/tasks/${task.id}`, { title: 'new' });
    assert.equal(res.status, 200);
    assert.equal(res.body.title, 'new');
    assert.equal(res.body.done, true);
  });

  test('with an empty body changes nothing', async () => {
    const user = await createUser(api);
    const task = await createTask(user.id, { title: 'same' });
    const res = await api('PATCH', `/tasks/${task.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, task);
  });

  test('returns 404 for an unknown task', async () => {
    const user = await createUser(api);
    const task = await createTask(user.id, { title: 'x' });
    await api('DELETE', `/users/${user.id}`);
    const res = await api('PATCH', `/tasks/${task.id}`, { done: true });
    assert.equal(res.status, 404);
  });
});
