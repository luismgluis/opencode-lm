import { randomBytes } from "node:crypto"
import path from "node:path"
import { Global } from "@opencode/util/global"

// ── Direct SQLite connection (no drizzle dependency) ──

// Resolve the same database file the server opens. The fork keeps the
// channel-suffixed name (opencode-dev.db) so existing users and sessions stay put.
export function resolveDbPath(): string {
  const flag = process.env.OPENCODE_DB
  if (flag) return flag === ":memory:" || path.isAbsolute(flag) ? flag : path.join(Global.Path.data, flag)
  return path.join(Global.Path.data, "opencode-dev.db")
}

let _db: any = null
function getDb() {
  if (!_db) {
    const { Database } = require("bun:sqlite")
    const dbPath = resolveDbPath()
    _db = new Database(dbPath)
    _db.exec("PRAGMA journal_mode = WAL")
    _db.exec("PRAGMA busy_timeout = 5000")
    // Ensure custom auth tables exist
    _db.exec(`CREATE TABLE IF NOT EXISTS user (
      id TEXT NOT NULL PRIMARY KEY,
      username TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin','member')),
      time_created INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
      time_updated INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    )`)
    _db.exec(`CREATE TABLE IF NOT EXISTS auth_session (
      id TEXT NOT NULL PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      token TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      time_created INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
      time_updated INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    )`)
    _db.exec("CREATE UNIQUE INDEX IF NOT EXISTS user_username_idx ON user(username)")
    // User key-value data store (projects, preferences, settings)
    _db.exec(`CREATE TABLE IF NOT EXISTS user_data (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '{}',
      time_updated INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
      PRIMARY KEY (user_id, key)
    )`)
  }
  return _db
}

export type User = {
  id: string
  username: string
  password_hash: string
  role: "admin" | "member"
  time_created: number
  time_updated: number
}

// ── User management (raw SQLite queries) ──

export function getUserById(id: string): User | undefined {
  return getDb().query("SELECT * FROM user WHERE id = ?").get(id)
}

export function getUserByUsername(username: string): User | undefined {
  return getDb().query("SELECT * FROM user WHERE username = ?").get(username)
}

export function getAllUsers(): Array<{ id: string; username: string; role: string; time_created: number }> {
  return getDb().query("SELECT id, username, role, time_created FROM user").all()
}

export function deleteUser(id: string) {
  getDb().run("DELETE FROM user WHERE id = ?", id)
}

export function updateUserRole(id: string, role: "admin" | "member") {
  getDb().run("UPDATE user SET role = ?, time_updated = ? WHERE id = ?", role, Date.now(), id)
}

export function countUsers(): number {
  const row = getDb().query("SELECT COUNT(*) as count FROM user").get() as { count: number } | undefined
  return row?.count ?? 0
}

export function updatePassword(id: string, passwordHash: string) {
  getDb().run("UPDATE user SET password_hash = ?, time_updated = ? WHERE id = ?", passwordHash, Date.now(), id)
}

export function createUser(username: string, passwordHash: string, role: "admin" | "member") {
  const id = randomBytes(16).toString("hex")
  getDb().run("INSERT INTO user (id, username, password_hash, role) VALUES (?, ?, ?, ?)", id, username, passwordHash, role)
  return id
}

// Session helpers

// Sessions ARE upstream tokens (opencode_session_<port>), recorded here so the fork's own pages can
// resolve which user is behind a session. Upstream's middleware authorizes the API by itself.
export function createSession(userId: string, token: string, ttlSeconds: number) {
  const user = getUserById(userId)
  if (!user) throw new Error("User not found")
  const expiresAt = Date.now() + ttlSeconds * 1000
  // The table was created by drizzle with NOT NULL timestamps and no defaults.
  const now = Date.now()
  getDb().run(
    "INSERT OR REPLACE INTO auth_session (id, user_id, token, expires_at, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?)",
    randomBytes(16).toString("hex"),
    user.id,
    token,
    expiresAt,
    now,
    now,
  )
  return {
    id: user.id,
    token,
    user: { id: user.id, username: user.username, role: user.role },
    expiresAt,
  }
}

export function getSessionByToken(token: string) {
  const row = getDb().query("SELECT user_id, expires_at FROM auth_session WHERE token = ?").get(token) as
    | { user_id: string; expires_at: number }
    | undefined
  if (!row) return null
  if (row.expires_at <= Date.now()) {
    getDb().run("DELETE FROM auth_session WHERE token = ?", token)
    return null
  }
  const user = getUserById(row.user_id)
  if (!user) return null
  return {
    id: user.id,
    token,
    user: { id: user.id, username: user.username, role: user.role },
    expiresAt: row.expires_at,
  }
}

export function deleteSession(token: string) {
  getDb().run("DELETE FROM auth_session WHERE token = ?", token)
}

// ── User data store (key-value, survives browser clears) ──

export function getUserData(userId: string, key: string): string | undefined {
  const row = getDb().query("SELECT value FROM user_data WHERE user_id = ? AND key = ?").get(userId, key) as { value: string } | undefined
  return row?.value
}

export function setUserData(userId: string, key: string, value: string) {
  getDb().run(
    `INSERT INTO user_data (user_id, key, value, time_updated) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, time_updated = excluded.time_updated`,
    userId, key, value, Date.now(),
  )
}

export function deleteUserData(userId: string, key: string) {
  getDb().run("DELETE FROM user_data WHERE user_id = ? AND key = ?", userId, key)
}
