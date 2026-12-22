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
} from './helpers.ts';

const api = useServer();

async function createTask(api: Api, userId: number, body: object): Promise<{ id: number }> {
  const res = await api('POST', `/users/${userId}/tasks`, body);
  if (res.status !== 201) throw new Error(`createTask: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

// The list endpoint has no ORDER BY, so compare ids as sorted sets.
async function listIds(userId: number, query = ''): Promise<number[]> {
  const res = await api('GET', `/users/${userId}/tasks${query}`);
  assert.equal(res.status, 200);
  return res.body.map((t: { id: number }) => t.id).sort((a: number, b: number) => a - b);
}

const ids = (...tasks: { id: number }[]) => tasks.map((t) => t.id).sort((a, b) => a - b);

describe('POST /users/:id/tasks', () => {
  test('creates an open task with no due date', async () => {
    const user = await createUser(api);
    const res = await api('POST', `/users/${user.id}/tasks`, { title: 'Write tests' });
    assert.equal(res.status, 201);
    assert.equal(res.body.title, 'Write tests');
    assert.equal(res.body.user_id, user.id);
    assert.equal(res.body.done, false);
    assert.equal(res.body.due_on, null);
    assert.equal(typeof res.body.id, 'number');
  });

  test('stores a due date', async () => {
    const user = await createUser(api);
    const res = await api('POST', `/users/${user.id}/tasks`, { title: 'Later', dueOn: FAR_FUTURE });
    assert.equal(res.status, 201);
    assert.notEqual(res.body.due_on, null);
  });

  test('requires a title', async () => {
    const user = await createUser(api);
    const res = await api('POST', `/users/${user.id}/tasks`, { dueOn: FAR_FUTURE });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'title is required' });
  });

  test('rejects a request with no body', async () => {
    const user = await createUser(api);
    const res = await api('POST', `/users/${user.id}/tasks`);
    assert.equal(res.status, 400);
  });

  test('returns 404 for an unknown user', async () => {
    const res = await api('POST', `/users/${MISSING_ID}/tasks`, { title: 'x' });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'user not found' });
  });
});

describe('GET /users/:id/tasks', () => {
  test("lists only that user's tasks", async () => {
    const alice = await createUser(api, 'Alice');
    const bob = await createUser(api, 'Bob');
    const a1 = await createTask(api, alice.id, { title: 'a1' });
    const a2 = await createTask(api, alice.id, { title: 'a2', dueOn: LONG_AGO });
    await createTask(api, bob.id, { title: 'b1' });
    assert.deepEqual(await listIds(alice.id), ids(a1, a2));
  });

  test('returns an empty list for a user with no tasks', async () => {
    const user = await createUser(api);
    assert.deepEqual(await listIds(user.id), []);
  });

  test('includes done tasks when unfiltered', async () => {
    const user = await createUser(api);
    const task = await createTask(api, user.id, { title: 'done', dueOn: LONG_AGO });
    await api('PATCH', `/tasks/${task.id}`, { done: true });
    assert.deepEqual(await listIds(user.id), ids(task));
  });

  test('ignores an unknown filter value', async () => {
    const user = await createUser(api);
    const a = await createTask(api, user.id, { title: 'a', dueOn: LONG_AGO });
    const b = await createTask(api, user.id, { title: 'b' });
    assert.deepEqual(await listIds(user.id, '?due=someday'), ids(a, b));
  });

  test('?due=overdue returns open tasks due before today', async () => {
    const user = await createUser(api);
    const overdue = await createTask(api, user.id, { title: 'overdue', dueOn: LONG_AGO });
    const doneOverdue = await createTask(api, user.id, { title: 'done', dueOn: LONG_AGO });
    await api('PATCH', `/tasks/${doneOverdue.id}`, { done: true });
    await createTask(api, user.id, { title: 'future', dueOn: FAR_FUTURE });
    await createTask(api, user.id, { title: 'no date' });
    assert.deepEqual(await listIds(user.id, '?due=overdue'), ids(overdue));
  });

  test('?due=today returns open tasks due today', async () => {
    await onOneDay(async (day) => {
      const user = await createUser(api);
      const dueToday = await createTask(api, user.id, { title: 'today', dueOn: day });
      const doneToday = await createTask(api, user.id, { title: 'done', dueOn: day });
      await api('PATCH', `/tasks/${doneToday.id}`, { done: true });
      await createTask(api, user.id, { title: 'overdue', dueOn: LONG_AGO });
      await createTask(api, user.id, { title: 'future', dueOn: FAR_FUTURE });
      await createTask(api, user.id, { title: 'no date' });
      assert.deepEqual(await listIds(user.id, '?due=today'), ids(dueToday));
      // A task due today is not overdue.
      assert.ok(!(await listIds(user.id, '?due=overdue')).includes(dueToday.id));
    });
  });
});

describe('PATCH /tasks/:id', () => {
  test('marks a task done', async () => {
    const user = await createUser(api);
    const task = await createTask(api, user.id, { title: 'finish me' });
    const res = await api('PATCH', `/tasks/${task.id}`, { done: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.done, true);
    assert.equal(res.body.title, 'finish me');
  });

  test('reopens a done task', async () => {
    const user = await createUser(api);
    const task = await createTask(api, user.id, { title: 'flip' });
    await api('PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api('PATCH', `/tasks/${task.id}`, { done: false });
    assert.equal(res.status, 200);
    assert.equal(res.body.done, false);
  });

  test('renames a task without changing done', async () => {
    const user = await createUser(api);
    const task = await createTask(api, user.id, { title: 'old' });
    await api('PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api('PATCH', `/tasks/${task.id}`, { title: 'new' });
    assert.equal(res.status, 200);
    assert.equal(res.body.title, 'new');
    assert.equal(res.body.done, true);
  });

  test('leaves the task unchanged with an empty body', async () => {
    const user = await createUser(api);
    const task = await createTask(api, user.id, { title: 'same' });
    const res = await api('PATCH', `/tasks/${task.id}`, {});
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, task);
  });

  test('persists the change', async () => {
    const user = await createUser(api);
    const task = await createTask(api, user.id, { title: 'persist' });
    await api('PATCH', `/tasks/${task.id}`, { done: true, title: 'persisted' });
    const list = await api('GET', `/users/${user.id}/tasks`);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].done, true);
    assert.equal(list.body[0].title, 'persisted');
  });

  test('returns 404 for an unknown task', async () => {
    const res = await api('PATCH', `/tasks/${MISSING_ID}`, { done: true });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });
});
