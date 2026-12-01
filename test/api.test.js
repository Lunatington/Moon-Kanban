import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDb } from '../server/db.js';
import { createStore } from '../server/store.js';
import { createApp } from '../server/app.js';

let server;
let base;
let cookie = '';

async function call(method, path, body, { json = true, auth = true } = {}) {
  const headers = {};
  if (auth && cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = json ? 'application/json' : 'text/plain';
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : json ? JSON.stringify(body) : body });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => null), headers: res.headers };
}

before(async () => {
  const store = createStore(openDb(':memory:'));
  server = http.createServer(createApp(store));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('API is locked until the account is set up and logged in', async () => {
  assert.equal((await call('GET', '/api/board')).status, 401);
  const st = await call('GET', '/api/auth/status');
  assert.equal(st.data.needsSetup, true);

  assert.equal((await call('POST', '/api/auth/setup', { username: 'luna', password: 'short' })).status, 400);
  const setup = await call('POST', '/api/auth/setup', { username: 'luna', password: 'supersecret' });
  assert.equal(setup.status, 200);
  assert.match(setup.headers.get('set-cookie'), /HttpOnly/);
  assert.match(setup.headers.get('set-cookie'), /SameSite=Strict/);

  // a second account can't be created
  assert.equal((await call('POST', '/api/auth/setup', { username: 'eve', password: 'supersecret' }, { auth: false })).status, 409);

  const board = await call('GET', '/api/board');
  assert.equal(board.status, 200);
  assert.equal(board.data.board.buckets.length, 5);
});

test('mutations require a JSON body (blocks cross-site form posts)', async () => {
  const r = await call('POST', '/api/tasks', 'bucket_id=1&title=x', { json: false });
  assert.equal(r.status, 415);
});

test('logout ends the session', async () => {
  await call('POST', '/api/auth/logout', {});
  assert.equal((await call('GET', '/api/board')).status, 401);
  const bad = await call('POST', '/api/auth/login', { username: 'luna', password: 'nope-nope' });
  assert.equal(bad.status, 401);
  const ok = await call('POST', '/api/auth/login', { username: 'LUNA', password: 'supersecret' });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/board')).status, 200);
});

test('static files are served with security headers, without path traversal', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  const trav = await fetch(base + '/..%2fpackage.json');
  assert.equal(trav.status, 404);
});
