import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'directory-test-'));
const csvFile = path.join(dir, 'companies.csv');
let server;
let base;

before(async () => {
  writeFileSync(csvFile, 'Company Name\nA\nB\n');
  server = createApp({ csvFile, dataDir: path.join(dir, 'data') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true });
});

/** A browser-like client that keeps its own cookie. */
function client() {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const text = typeof body === 'string';
    const res = await fetch(base + url, {
      method,
      headers: { cookie, ...(body ? { 'content-type': text ? 'text/csv' : 'application/json' } : {}), ...headers },
      body: body && !text ? JSON.stringify(body) : body,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, set, ...(await res.json()) };
  };
}
const admin = client();
const member = client();

test('everything is closed until the first administrator is created', async () => {
  assert.equal((await admin('GET', '/api/companies')).status, 401);
  assert.equal((await admin('GET', '/api/state')).setupNeeded, true);
  assert.equal((await admin('POST', '/api/setup', { username: 'boss', password: 'short' })).status, 400);
  const made = await admin('POST', '/api/setup', { username: 'boss', password: 'boss-password' });
  assert.equal(made.user.role, 'admin');
  assert.match(made.set, /HttpOnly; SameSite=Strict/);
  assert.equal((await admin('GET', '/api/companies')).companies.length, 2);
});

test('the first-start page cannot be used again', async () => {
  assert.equal((await client()('POST', '/api/setup', { username: 'evil', password: 'evil-password' })).status, 409);
});

test('administrators create accounts; users can only browse', async () => {
  assert.equal((await admin('POST', '/api/users', { username: 'member', password: 'member-password', role: 'user' })).status, 200);
  assert.equal((await admin('POST', '/api/users', { username: 'MEMBER', password: 'member-password', role: 'user' })).status, 409);
  assert.equal((await admin('POST', '/api/users', { username: 'other', password: 'other-password', role: 'root' })).status, 400);
  assert.equal((await member('POST', '/api/login', { username: 'member', password: 'wrong-password' })).status, 401);
  assert.equal((await member('POST', '/api/login', { username: 'member', password: 'member-password' })).status, 200);
  assert.equal((await member('GET', '/api/companies')).status, 200);
  for (const [method, url, body] of [
    ['GET', '/api/users'],
    ['POST', '/api/users', { username: 'x12', password: 'x-password', role: 'admin' }],
    ['PATCH', '/api/users/2', { role: 'admin' }],
    ['DELETE', '/api/users/1'],
    ['PUT', '/api/companies', 'Company Name\nHacked\n'],
  ]) assert.equal((await member(method, url, body)).status, 403, `${method} ${url}`);
});

test('a new administrator has full access, and nobody can lock themselves out', async () => {
  const second = client();
  const { id } = await admin('POST', '/api/users', { username: 'second', password: 'second-password', role: 'admin' });
  await second('POST', '/api/login', { username: 'second', password: 'second-password' });
  assert.equal((await second('GET', '/api/users')).users.length, 3);
  assert.equal((await second('GET', '/api/users')).users[0].password, undefined);
  assert.equal((await second('DELETE', `/api/users/${id}`)).status, 400);
  assert.equal((await second('PATCH', `/api/users/${id}`, { role: 'user' })).status, 400);
  assert.equal((await admin('PATCH', `/api/users/${id}`, { role: 'user' })).status, 200);
  assert.equal((await second('GET', '/api/users')).status, 403);
  assert.equal((await admin('DELETE', `/api/users/${id}`)).status, 200);
  assert.equal((await second('GET', '/api/companies')).status, 401);
});

test('changing a password ends the other sessions', async () => {
  const phone = client();
  await phone('POST', '/api/login', { username: 'member', password: 'member-password' });
  assert.equal((await member('POST', '/api/password', { current: 'nope', password: 'new-password' })).status, 400);
  assert.equal((await member('POST', '/api/password', { current: 'member-password', password: 'new-password' })).status, 200);
  assert.equal((await member('GET', '/api/companies')).status, 200);
  assert.equal((await phone('GET', '/api/companies')).status, 401);
});

test('replacing the data checks the file first and keeps a backup', async () => {
  assert.equal((await admin('PUT', '/api/companies', 'wrong,file\n1,2\n')).status, 400);
  assert.equal((await admin('GET', '/api/companies')).companies.length, 2);
  assert.equal((await admin('PUT', '/api/companies', 'Company Name\nNew\n')).count, 1);
  assert.equal((await admin('GET', '/api/companies')).companies[0].name, 'New');
  assert.match(readFileSync(path.join(dir, 'data', 'previous-companies.csv'), 'utf8'), /A\nB/);
});

test('logging out ends the session', async () => {
  await member('POST', '/api/logout');
  assert.equal((await member('GET', '/api/companies')).status, 401);
});

test('repeated wrong passwords are blocked', async () => {
  const guess = client();
  let last;
  for (let i = 0; i < 11; i++) last = await guess('POST', '/api/login', { username: 'nobody', password: `guess-${i}` });
  assert.equal(last.status, 429);
});

test('requests from other websites and unknown paths are refused', async () => {
  assert.equal((await admin('DELETE', '/api/users/2', undefined, { origin: 'http://evil.example' })).status, 403);
  const status = (options) => new Promise((resolve) => http.get({ port: server.address().port, host: '127.0.0.1', ...options }, (r) => resolve(r.resume().statusCode)));
  assert.equal(await status({ path: '/api/state', headers: { host: 'evil.example' } }), 403);
  assert.equal(await status({ path: '/../accounts.js' }), 404);
  assert.equal(await status({ path: '/data/accounts.db' }), 404);
});
