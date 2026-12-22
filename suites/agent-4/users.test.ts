import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createUser, missingUserId, uniqueEmail, useServer } from './helpers.ts';

const api = useServer();

describe('POST /users', () => {
  test('creates a user and returns it with an id', async () => {
    const email = uniqueEmail();
    const res = await api('POST', '/users', { email, name: 'Ada' });
    assert.equal(res.status, 201);
    assert.equal(res.body.email, email);
    assert.equal(res.body.name, 'Ada');
    assert.equal(typeof res.body.id, 'number');
    assert.ok(res.body.created_at);
  });

  test('rejects a missing email or name with 400', async () => {
    for (const body of [{ name: 'No Email' }, { email: uniqueEmail() }, {}]) {
      const res = await api('POST', '/users', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error, 'email and name are required');
    }
  });

  test('rejects an empty body with 400', async () => {
    const res = await api('POST', '/users');
    assert.equal(res.status, 400);
  });

  test('rejects a duplicate email with 409', async () => {
    const email = uniqueEmail();
    assert.equal((await api('POST', '/users', { email, name: 'First' })).status, 201);
    const res = await api('POST', '/users', { email, name: 'Second' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'email already registered');
  });

  test('rejects invalid JSON with 400', async () => {
    const res = await api('POST', '/users', '{not json');
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'invalid JSON');
  });
});

describe('GET /users', () => {
  test('lists users, including newly created ones', async () => {
    const a = await createUser(api, 'A');
    const b = await createUser(api, 'B');
    const res = await api('GET', '/users');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    // Other test files share the database, so check membership, not the length.
    const ids = res.body.map((u: any) => u.id);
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
    const res = await api('GET', `/users/${await missingUserId(api)}`);
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'not found');
  });

  test('returns 404 for a non-numeric id', async () => {
    const res = await api('GET', '/users/abc');
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'no route');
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
    const res = await api('DELETE', `/users/${await missingUserId(api)}`);
    assert.equal(res.status, 404);
  });

  test("deletes the user's tasks with it", async () => {
    const user = await createUser(api);
    const task = await api('POST', `/users/${user.id}/tasks`, { title: 'Gone soon' });
    assert.equal(task.status, 201);
    await api('DELETE', `/users/${user.id}`);
    const res = await api('PATCH', `/tasks/${task.body.id}`, { done: true });
    assert.equal(res.status, 404);
  });
});

describe('routing', () => {
  test('returns 404 for an unknown route', async () => {
    const res = await api('GET', '/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'no route');
  });

  test('returns 404 for a known path with the wrong method', async () => {
    const res = await api('PUT', '/users');
    assert.equal(res.status, 404);
  });
});
