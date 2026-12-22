import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

// Every test file shares one database and runs in parallel with the others, so each test
// creates its own user and only looks at that user's rows.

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

async function patch(path: string, body: unknown) {
  return fetch(app.url + path, { method: 'PATCH', body: JSON.stringify(body) });
}

async function newUser(): Promise<number> {
  const res = await post('/users', { email: `tasks-${randomUUID()}@example.com`, name: 'Tasks' });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

async function titles(path: string): Promise<string[]> {
  const res = await fetch(app.url + path);
  assert.equal(res.status, 200);
  const tasks: { title: string }[] = await res.json();
  return tasks.map((t) => t.title).sort();
}

const unknownId = 2_000_000_000;

test('creates a task', async () => {
  const userId = await newUser();
  const res = await post(`/users/${userId}/tasks`, { title: 'Pay rent' });
  assert.equal(res.status, 201);
  const task = await res.json();
  assert.equal(task.title, 'Pay rent');
  assert.equal(task.user_id, userId);
  assert.equal(task.done, false);
  assert.equal(task.due_on, null);
});

test('rejects a task without a title', async () => {
  const userId = await newUser();
  const res = await post(`/users/${userId}/tasks`, { dueOn: today() });
  assert.equal(res.status, 400);
});

test('rejects a task for an unknown user', async () => {
  const res = await post(`/users/${unknownId}/tasks`, { title: 'Orphan' });
  assert.equal(res.status, 404);
});

test("lists only the user's own tasks", async () => {
  const alice = await newUser();
  const bob = await newUser();
  await post(`/users/${alice}/tasks`, { title: 'A1' });
  await post(`/users/${alice}/tasks`, { title: 'A2' });
  await post(`/users/${bob}/tasks`, { title: 'B1' });
  assert.deepEqual(await titles(`/users/${alice}/tasks`), ['A1', 'A2']);
  assert.deepEqual(await titles(`/users/${bob}/tasks`), ['B1']);
});

test('due=today and due=overdue filter by the server date and skip done tasks', async () => {
  const userId = await newUser();
  await post(`/users/${userId}/tasks`, { title: 'today', dueOn: today() });
  await post(`/users/${userId}/tasks`, { title: 'past', dueOn: '2000-01-01' });
  await post(`/users/${userId}/tasks`, { title: 'future', dueOn: '2999-01-01' });
  await post(`/users/${userId}/tasks`, { title: 'undated' });
  const done = await (
    await post(`/users/${userId}/tasks`, { title: 'done', dueOn: '2000-01-01' })
  ).json();
  await patch(`/tasks/${done.id}`, { done: true });

  assert.deepEqual(await titles(`/users/${userId}/tasks?due=today`), ['today']);
  assert.deepEqual(await titles(`/users/${userId}/tasks?due=overdue`), ['past']);
  assert.deepEqual(await titles(`/users/${userId}/tasks`), [
    'done',
    'future',
    'past',
    'today',
    'undated',
  ]);
});

test('updates a task', async () => {
  const userId = await newUser();
  const task = await (await post(`/users/${userId}/tasks`, { title: 'Draft' })).json();

  const renamed = await patch(`/tasks/${task.id}`, { title: 'Final' });
  assert.equal(renamed.status, 200);
  assert.equal((await renamed.json()).done, false);

  const finished = await (await patch(`/tasks/${task.id}`, { done: true })).json();
  assert.equal(finished.title, 'Final');
  assert.equal(finished.done, true);
});

test('updating an unknown task is a 404', async () => {
  const res = await patch(`/tasks/${unknownId}`, { done: true });
  assert.equal(res.status, 404);
});
