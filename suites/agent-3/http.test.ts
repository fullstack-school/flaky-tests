import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { api, useServer } from './helpers.ts';

const server = useServer();

describe('routing and request parsing', () => {
  test('returns 404 for an unknown path', async () => {
    const res = await api(server.url(), 'GET', '/nope');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });

  test('returns 404 for a known path with the wrong method', async () => {
    const res = await api(server.url(), 'PUT', '/users');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });

  test('rejects a body that is not JSON', async () => {
    const res = await api(server.url(), 'POST', '/users', '{not json');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'invalid JSON' });
  });

  test('ignores the query string when matching routes', async () => {
    const res = await api(server.url(), 'GET', '/users?x=1');
    assert.equal(res.status, 200);
  });

  test('answers with JSON', async () => {
    const res = await fetch(`${server.url()}/users`);
    assert.equal(res.headers.get('content-type'), 'application/json');
    await res.arrayBuffer();
  });
});
