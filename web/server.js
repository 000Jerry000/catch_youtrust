import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Accounts, UserError } from './accounts.js';
import { parseCompanies } from './companies.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const COOKIE = 'directory_session';
const MAX_BODY = 20 * 1024 * 1024;

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/filters.js': ['filters.js', 'text/javascript; charset=utf-8'],
};
const SECURITY_HEADERS = {
  // Logos are loaded from the YOUTRUST image server; everything else is local.
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' https: data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

/** The company list. The CSV file is the only copy; it is read again whenever it changes. */
class CompanyFile {
  constructor(file, backup) {
    this.file = file;
    this.backup = backup;
    this.stamp = null;
    this.companies = [];
  }
  read() {
    if (!existsSync(this.file)) throw new UserError(404, `No company data found. Expected ${this.file}`);
    const { mtimeMs, size } = statSync(this.file);
    const stamp = `${mtimeMs}:${size}`;
    if (stamp !== this.stamp) {
      try {
        this.companies = parseCompanies(readFileSync(this.file, 'utf8'));
      } catch (e) {
        throw new UserError(500, `Could not read ${path.basename(this.file)}: ${e.message}`);
      }
      this.stamp = stamp;
    }
    return { companies: this.companies, updatedAt: mtimeMs };
  }
  replace(csvText) {
    let companies;
    try {
      companies = parseCompanies(csvText);
    } catch (e) {
      throw new UserError(400, e.message);
    }
    if (existsSync(this.file)) copyFileSync(this.file, this.backup);
    const temp = `${this.file}.new`;
    writeFileSync(temp, csvText);
    renameSync(temp, this.file);
    return companies.length;
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new UserError(413, 'The file is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function readJson(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new UserError(415, 'Expected JSON.');
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError(400, 'Invalid JSON.');
  }
  if (typeof body !== 'object' || body === null) throw new UserError(400, 'Invalid JSON.');
  return body;
}

export function createApp({ csvFile, dataDir }) {
  mkdirSync(dataDir, { recursive: true });
  const accounts = new Accounts(path.join(dataDir, 'accounts.db'));
  const data = new CompanyFile(csvFile, path.join(dataDir, 'previous-companies.csv'));

  const tokenOf = (req) => req.headers.cookie?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`))?.[1];
  const cookie = (token, maxAge) => ({
    'Set-Cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`,
  });
  const login = (id) => {
    const { token, maxAge } = accounts.startSession(id);
    return { body: { user: accounts.userForToken(token) }, headers: cookie(token, maxAge) };
  };

  // access: 'public' | 'user' | 'admin'
  const routes = [
    ['GET', '/api/state', 'public', ({ user }) => ({ body: { user, setupNeeded: accounts.isEmpty() } })],
    ['POST', '/api/setup', 'public', async ({ req }) => {
      const { username, password } = await readJson(req);
      return login(await accounts.create({ username, password, role: 'admin' }, { first: true }));
    }],
    ['POST', '/api/login', 'public', async ({ req }) => {
      const { username, password } = await readJson(req);
      return login((await accounts.authenticate(username, password)).id);
    }],
    ['POST', '/api/logout', 'public', ({ req }) => {
      accounts.endSession(tokenOf(req));
      return { body: {}, headers: cookie('', 0) };
    }],
    ['POST', '/api/password', 'user', async ({ req, user }) => {
      const { current, password } = await readJson(req);
      await accounts.authenticate(user.username, current).catch((e) => {
        throw e.status === 401 ? new UserError(400, 'Your current password is wrong.') : e;
      });
      await accounts.update(user.id, { password });
      return login(user.id);
    }],
    ['GET', '/api/companies', 'user', () => ({ body: data.read() })],
    ['PUT', '/api/companies', 'admin', async ({ req }) => ({ body: { count: data.replace(await readBody(req)) } })],
    ['GET', '/api/users', 'admin', () => ({ body: { users: accounts.list() } })],
    ['POST', '/api/users', 'admin', async ({ req }) => ({ body: { id: await accounts.create(await readJson(req)) } })],
    ['PATCH', '/api/users/:id', 'admin', async ({ req, user, id }) => {
      const { role, password } = await readJson(req);
      if (id === user.id) throw new UserError(400, 'You cannot change your own role or reset your own password here.');
      await accounts.update(id, { role, password });
      return { body: {} };
    }],
    ['DELETE', '/api/users/:id', 'admin', ({ user, id }) => {
      // Since nobody can delete or demote themselves, one administrator always remains.
      if (id === user.id) throw new UserError(400, 'You cannot delete your own account.');
      accounts.remove(id);
      return { body: {} };
    }],
  ];

  async function handle(req, pathname) {
    // The page is only ever opened by a local name; anything else is another website reaching in.
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1'].includes(host)) throw new UserError(403, 'Open this page through localhost.');
    if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
      throw new UserError(403, 'Request from another website refused.');
    }

    const [, base, id] = pathname.match(/^(\/api\/users)\/(\d+)$/) ?? [];
    const pattern = base ? `${base}/:id` : pathname;
    const route = routes.find(([method, p]) => method === req.method && p === pattern);
    if (!route) throw new UserError(404, 'Not found.');
    const user = accounts.userForToken(tokenOf(req));
    if (route[2] !== 'public' && !user) throw new UserError(401, 'Please log in.');
    if (route[2] === 'admin' && user.role !== 'admin') throw new UserError(403, 'Only administrators can do this.');
    return route[3]({ req, user, id: Number(id) });
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, type, body, headers = {}) => {
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
      res.end(body);
    };
    const json = (status, body, headers) => send(status, 'application/json; charset=utf-8', JSON.stringify(body), headers);
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && Object.hasOwn(STATIC, pathname)) {
        const [file, type] = STATIC[pathname];
        return send(200, type, await readFile(path.join(here, 'public', file)));
      }
      const { body, headers } = await handle(req, pathname);
      json(200, body, headers);
    } catch (e) {
      if (!(e instanceof UserError)) console.error(e);
      // Close after an error: part of the request may not have been read.
      json(e.status ?? 500, { error: e instanceof UserError ? e.message : 'Something went wrong on the server.' }, { Connection: 'close' });
    }
  });
  server.on('close', () => accounts.close());
  return server;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const port = Number(process.env.PORT) || 3000;
  const server = createApp({
    csvFile: path.resolve(process.env.CSV_FILE || path.join(here, '..', 'database.csv')),
    dataDir: path.join(here, 'data'),
  });
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. The directory may already be running: http://localhost:${port}\nTo use another port, set the PORT environment variable.` : e.message);
    process.exit(1);
  });
  // Only reachable from this computer.
  server.listen(port, '127.0.0.1', () => console.log(`Company directory: http://localhost:${port}  (Ctrl+C to stop)`));
}
