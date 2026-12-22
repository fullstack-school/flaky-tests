import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createUser, MISSING_ID, uniqueEmail, useServer } from './helpers.ts';

const api = useServer();

describe('POST /users', () => {
  test('creates a user and returns it with an id and created_at', async () => {
    const email = uniqueEmail();
    const res = await api('POST', '/users', { email, name: 'Ada' });
    assert.equal(res.status, 201);
    assert.equal(res.body.email, email);
    assert.equal(res.body.name, 'Ada');
    assert.equal(typeof res.body.id, 'number');
    assert.ok(!Number.isNaN(Date.parse(res.body.created_at)));
  });

  test('rejects a missing email', async () => {
    const res = await api('POST', '/users', { name: 'Ada' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'email and name are required' });
  });

  test('rejects a missing name', async () => {
    const res = await api('POST', '/users', { email: uniqueEmail() });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'email and name are required' });
  });

  test('rejects empty strings', async () => {
    const res = await api('POST', '/users', { email: '', name: '' });
    assert.equal(res.status, 400);
  });

  test('rejects a request with no body', async () => {
    const res = await api('POST', '/users');
    assert.equal(res.status, 400);
  });

  test('rejects invalid JSON', async () => {
    const res = await api('POST', '/users', '{"email":');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'invalid JSON' });
  });

  test('rejects a duplicate email with 409', async () => {
    const email = uniqueEmail();
    const first = await api('POST', '/users', { email, name: 'First' });
    assert.equal(first.status, 201);
    const second = await api('POST', '/users', { email, name: 'Second' });
    assert.equal(second.status, 409);
    assert.deepEqual(second.body, { error: 'email already registered' });
  });
});

describe('GET /users', () => {
  test('lists users, including ones just created', async () => {
    const a = await createUser(api, 'A');
    const b = await createUser(api, 'B');
    const res = await api('GET', '/users');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    // Other test files add users to the same database at the same time: check membership, not length.
    const ids = res.body.map((u: { id: number }) => u.id);
    assert.ok(ids.includes(a.id));
    assert.ok(ids.includes(b.id));
  });
});

describe('GET /users/:id', () => {
  test('returns the user', async () => {
    const user = await createUser(api, 'Grace');
    const res = await api('GET', `/users/${user.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, user);
  });

  test('returns 404 for an unknown id', async () => {
    const res = await api('GET', `/users/${MISSING_ID}`);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });

  test('does not match a non-numeric id', async () => {
    const res = await api('GET', '/users/abc');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });
});

describe('DELETE /users/:id', () => {
  test('deletes the user and returns 204 with no body', async () => {
    const user = await createUser(api);
    const res = await api('DELETE', `/users/${user.id}`);
    assert.equal(res.status, 204);
    assert.equal(res.body, null);
    assert.equal((await api('GET', `/users/${user.id}`)).status, 404);
  });

  test('returns 404 when the user does not exist', async () => {
    const res = await api('DELETE', `/users/${MISSING_ID}`);
    assert.equal(res.status, 404);
  });

  test('returns 404 the second time', async () => {
    const user = await createUser(api);
    assert.equal((await api('DELETE', `/users/${user.id}`)).status, 204);
    assert.equal((await api('DELETE', `/users/${user.id}`)).status, 404);
  });

  test("deletes the user's tasks with it", async () => {
    const user = await createUser(api);
    const task = await api('POST', `/users/${user.id}/tasks`, { title: 'orphan?' });
    assert.equal(task.status, 201);
    assert.equal((await api('DELETE', `/users/${user.id}`)).status, 204);
    const patch = await api('PATCH', `/tasks/${task.body.id}`, { done: true });
    assert.equal(patch.status, 404);
  });

  test('frees the email for a new registration', async () => {
    const email = uniqueEmail();
    const first = await api('POST', '/users', { email, name: 'Old' });
    assert.equal((await api('DELETE', `/users/${first.body.id}`)).status, 204);
    const second = await api('POST', '/users', { email, name: 'New' });
    assert.equal(second.status, 201);
    assert.notEqual(second.body.id, first.body.id);
  });
});

describe('routing', () => {
  test('returns 404 for an unknown path', async () => {
    const res = await api('GET', '/nope');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });

  test('returns 404 for a known path with the wrong method', async () => {
    const res = await api('PUT', '/users');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });

  test('responds with a JSON content type', async () => {
    const res = await api('GET', '/users');
    assert.equal(res.headers.get('content-type'), 'application/json');
  });
});
