// Accounts and login sessions, stored in SQLite.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 10;
const LOCK_MS = 10 * 60 * 1000;

/** An error whose message is meant for the user. */
export class UserError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}
async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return timingSafeEqual(await scryptAsync(password, salt, 64), key);
}
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

function checkUsername(username) {
  const name = typeof username === 'string' ? username.trim() : '';
  if (!/^[\p{L}\p{N}._@-]{3,50}$/u.test(name)) {
    throw new UserError(400, 'Username must be 3 to 50 letters, numbers or . _ - @');
  }
  return name;
}
function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    throw new UserError(400, 'Password must be at least 8 characters.');
  }
  return password;
}
function checkRole(role) {
  if (role !== 'admin' && role !== 'user') throw new UserError(400, 'Role must be admin or user.');
  return role;
}

export class Accounts {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
    `);
    this.failures = new Map(); // username -> { count, until }
    // Checked when the username does not exist, so both cases take equally long.
    this.dummyHash = hashPassword(randomBytes(16).toString('hex'));
  }

  isEmpty() {
    return this.db.prepare('SELECT 1 FROM users LIMIT 1').get() === undefined;
  }

  list() {
    return this.db.prepare('SELECT id, username, role, created_at AS createdAt FROM users ORDER BY id').all();
  }

  async create({ username, password, role }, { first = false } = {}) {
    const name = checkUsername(username);
    checkRole(role);
    const hash = await hashPassword(checkPassword(password));
    if (first && !this.isEmpty()) throw new UserError(409, 'An administrator already exists. Please log in.');
    if (this.db.prepare('SELECT 1 FROM users WHERE username = ?').get(name)) {
      throw new UserError(409, 'That username is already taken.');
    }
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO users (username, password, role, created_at) VALUES (?, ?, ?, ?)')
      .run(name, hash, role, Date.now());
    return Number(lastInsertRowid);
  }

  async update(id, { role, password }) {
    if (role !== undefined) checkRole(role);
    const hash = password === undefined ? null : await hashPassword(checkPassword(password));
    if (!this.db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) throw new UserError(404, 'Account not found.');
    if (role !== undefined) this.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
    if (hash) {
      this.db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, id);
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); // log out everywhere
    }
  }

  remove(id) {
    const { changes } = this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
    if (!changes) throw new UserError(404, 'Account not found.');
  }

  async authenticate(username, password) {
    const name = typeof username === 'string' ? username.trim() : '';
    const key = name.toLowerCase();
    const failed = this.failures.get(key);
    if (failed && failed.until < Date.now()) this.failures.delete(key);
    else if (failed?.count >= MAX_FAILURES) {
      throw new UserError(429, 'Too many failed attempts. Try again in 10 minutes.');
    }
    const user = this.db.prepare('SELECT * FROM users WHERE username = ?').get(name);
    const ok = await verifyPassword(String(password ?? ''), user?.password ?? (await this.dummyHash));
    if (!user || !ok) {
      if (this.failures.size > 1000) this.failures.clear();
      const count = (this.failures.get(key)?.count ?? 0) + 1;
      this.failures.set(key, { count, until: Date.now() + LOCK_MS });
      throw new UserError(401, 'Wrong username or password.');
    }
    this.failures.delete(key);
    return user;
  }

  startSession(userId) {
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hashToken(token), userId, Date.now() + SESSION_MS);
    return { token, maxAge: SESSION_MS / 1000 };
  }

  userForToken(token) {
    if (!token) return null;
    return (
      this.db
        .prepare(
          `SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token = ? AND s.expires_at > ?`,
        )
        .get(hashToken(token), Date.now()) ?? null
    );
  }

  endSession(token) {
    if (token) this.db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
  }

  close() {
    this.db.close();
  }
}
