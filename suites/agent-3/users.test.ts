import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  api,
  createTask,
  createUser,
  MISSING_ID,
  type User,
  uniqueEmail,
  useServer,
} from './helpers.ts';

const server = useServer();

describe('POST /users', () => {
  test('creates a user and returns it with an id', async () => {
    const email = uniqueEmail();
    const res = await api<User>(server.url(), 'POST', '/users', { email, name: 'Ada' });
    assert.equal(res.status, 201);
    assert.equal(res.body.email, email);
    assert.equal(res.body.name, 'Ada');
    assert.equal(typeof res.body.id, 'number');
    assert.ok(!Number.isNaN(Date.parse(res.body.created_at)));
  });

  test('rejects a missing email', async () => {
    const res = await api(server.url(), 'POST', '/users', { name: 'Ada' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'email and name are required' });
  });

  test('rejects a missing name', async () => {
    const res = await api(server.url(), 'POST', '/users', { email: uniqueEmail() });
    assert.equal(res.status, 400);
  });

  test('rejects empty strings', async () => {
    const res = await api(server.url(), 'POST', '/users', { email: '', name: '' });
    assert.equal(res.status, 400);
  });

  test('rejects a request with no body', async () => {
    const res = await api(server.url(), 'POST', '/users');
    assert.equal(res.status, 400);
  });

  test('rejects a second user with the same email', async () => {
    const email = uniqueEmail();
    const first = await api(server.url(), 'POST', '/users', { email, name: 'First' });
    assert.equal(first.status, 201);
    const second = await api(server.url(), 'POST', '/users', { email, name: 'Second' });
    assert.equal(second.status, 409);
    assert.deepEqual(second.body, { error: 'email already registered' });
  });
});

describe('GET /users', () => {
  test('lists users, including ones just created', async () => {
    // Other test files add users to the same database at the same time, so check membership,
    // not the length of the list.
    const a = await createUser(server.url(), 'A');
    const b = await createUser(server.url(), 'B');
    const res = await api<User[]>(server.url(), 'GET', '/users');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    const ids = res.body.map((u) => u.id);
    assert.ok(ids.includes(a.id));
    assert.ok(ids.includes(b.id));
  });
});

describe('GET /users/:id', () => {
  test('returns the user', async () => {
    const user = await createUser(server.url(), 'Grace');
    const res = await api<User>(server.url(), 'GET', `/users/${user.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, user);
  });

  test('returns 404 for an unknown id', async () => {
    const res = await api(server.url(), 'GET', `/users/${MISSING_ID}`);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });

  test('does not match a non-numeric id', async () => {
    const res = await api(server.url(), 'GET', '/users/abc');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });
});

describe('DELETE /users/:id', () => {
  test('deletes the user', async () => {
    const user = await createUser(server.url());
    const del = await api(server.url(), 'DELETE', `/users/${user.id}`);
    assert.equal(del.status, 204);
    assert.equal(del.body, null);
    const get = await api(server.url(), 'GET', `/users/${user.id}`);
    assert.equal(get.status, 404);
  });

  test('returns 404 the second time', async () => {
    const user = await createUser(server.url());
    assert.equal((await api(server.url(), 'DELETE', `/users/${user.id}`)).status, 204);
    assert.equal((await api(server.url(), 'DELETE', `/users/${user.id}`)).status, 404);
  });

  test('returns 404 for an unknown id', async () => {
    const res = await api(server.url(), 'DELETE', `/users/${MISSING_ID}`);
    assert.equal(res.status, 404);
  });

  test("deletes the user's tasks with them", async () => {
    const user = await createUser(server.url());
    const task = await createTask(server.url(), user.id, { title: 'orphan' });
    assert.equal((await api(server.url(), 'DELETE', `/users/${user.id}`)).status, 204);
    const tasks = await api(server.url(), 'GET', `/users/${user.id}/tasks`);
    assert.deepEqual(tasks.body, []);
    const patch = await api(server.url(), 'PATCH', `/tasks/${task.id}`, { done: true });
    assert.equal(patch.status, 404);
  });

  test('frees the email for a new user', async () => {
    const email = uniqueEmail();
    const first = await api<User>(server.url(), 'POST', '/users', { email, name: 'Old' });
    await api(server.url(), 'DELETE', `/users/${first.body.id}`);
    const second = await api<User>(server.url(), 'POST', '/users', { email, name: 'New' });
    assert.equal(second.status, 201);
    assert.notEqual(second.body.id, first.body.id);
  });
});
