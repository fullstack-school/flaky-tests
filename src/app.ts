import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { today } from './dates.ts';
import { pool } from './db.ts';
import { startWorker } from './worker.ts';

type Handler = (params: string[], body: any, url: URL) => Promise<[number, unknown]>;

const routes: [string, RegExp, Handler][] = [
  [
    'POST',
    /^\/users$/,
    async (_p, body) => {
      if (!body?.email || !body?.name) return [400, { error: 'email and name are required' }];
      try {
        const { rows } = await pool.query(
          'INSERT INTO users (email, name) VALUES ($1, $2) RETURNING *',
          [body.email, body.name],
        );
        return [201, rows[0]];
      } catch (err: any) {
        if (err.code === '23505') return [409, { error: 'email already registered' }];
        throw err;
      }
    },
  ],
  [
    'GET',
    /^\/users$/,
    async () => {
      const { rows } = await pool.query('SELECT * FROM users');
      return [200, rows];
    },
  ],
  [
    'GET',
    /^\/users\/(\d+)$/,
    async ([id]) => {
      const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
      return rows[0] ? [200, rows[0]] : [404, { error: 'not found' }];
    },
  ],
  [
    'DELETE',
    /^\/users\/(\d+)$/,
    async ([id]) => {
      const { rowCount } = await pool.query('DELETE FROM users WHERE id = $1', [id]);
      return rowCount ? [204, null] : [404, { error: 'not found' }];
    },
  ],
  [
    'POST',
    /^\/users\/(\d+)\/tasks$/,
    async ([id], body) => {
      if (!body?.title) return [400, { error: 'title is required' }];
      const user = await pool.query('SELECT 1 FROM users WHERE id = $1', [id]);
      if (!user.rowCount) return [404, { error: 'user not found' }];
      const { rows } = await pool.query(
        'INSERT INTO tasks (user_id, title, due_on) VALUES ($1, $2, $3) RETURNING *',
        [id, body.title, body.dueOn ?? null],
      );
      return [201, rows[0]];
    },
  ],
  [
    'GET',
    /^\/users\/(\d+)\/tasks$/,
    async ([id], _b, url) => {
      const filter = url.searchParams.get('due');
      const day = today();
      const where =
        filter === 'today'
          ? 'AND NOT done AND due_on = $2'
          : filter === 'overdue'
            ? 'AND NOT done AND due_on < $2'
            : '';
      const params = filter === 'today' || filter === 'overdue' ? [id, day] : [id];
      const { rows } = await pool.query(`SELECT * FROM tasks WHERE user_id = $1 ${where}`, params);
      return [200, rows];
    },
  ],
  [
    'PATCH',
    /^\/tasks\/(\d+)$/,
    async ([id], body) => {
      const { rows } = await pool.query(
        'UPDATE tasks SET done = coalesce($2, done), title = coalesce($3, title) WHERE id = $1 RETURNING *',
        [id, body?.done ?? null, body?.title ?? null],
      );
      return rows[0] ? [200, rows[0]] : [404, { error: 'not found' }];
    },
  ],
  [
    'POST',
    /^\/users\/(\d+)\/digest$/,
    async ([id]) => {
      const user = await pool.query('SELECT 1 FROM users WHERE id = $1', [id]);
      if (!user.rowCount) return [404, { error: 'user not found' }];
      const { rows } = await pool.query(
        `INSERT INTO jobs (kind, user_id) VALUES ('digest', $1) RETURNING id, status`,
        [id],
      );
      return [202, { jobId: rows[0].id, status: rows[0].status }];
    },
  ],
  [
    'GET',
    /^\/jobs\/(\d+)$/,
    async ([id]) => {
      const { rows } = await pool.query('SELECT * FROM jobs WHERE id = $1', [id]);
      return rows[0] ? [200, rows[0]] : [404, { error: 'not found' }];
    },
  ],
];

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"invalid JSON"}');
    return;
  }
  for (const [method, pattern, handler] of routes) {
    const match = url.pathname.match(pattern);
    if (match && req.method === method) {
      const [status, payload] = await handler(match.slice(1), body, url);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(payload === null ? undefined : JSON.stringify(payload));
      return;
    }
  }
  res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"no route"}');
}

// Starts the API and the job worker on a free port. Tests call this.
export async function startServer(port = 0): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: String(err?.message ?? err) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(port, resolve));
  const stopWorker = startWorker();
  const { port: actual } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${actual}`,
    close: async () => {
      await stopWorker();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
