import { Hono } from "hono"
import { Option } from "effect"
import { ServerAuth } from "../auth"
import { hashPassword, verifyPassword } from "./hash"
import {
  countUsers,
  createSession,
  deleteSession,
  getSessionByToken,
  getUserByUsername,
  updateUserRole,
  deleteUser,
  getAllUsers,
  getUserById,
  updatePassword,
  getUserData,
  setUserData,
  deleteUserData,
  createUser,
} from "./session"

// Cookie that carries the fork's identity token (which user is logged in, for the HTML pages).
const SESSION_COOKIE_RE = /opencode_session(?:_\d+)?=([^;]+)/

// The upstream session cookie carried by this request (its name has the port appended).
function sessionToken(c: any): string | null {
  const value = SESSION_COOKIE_RE.exec(c.req.header("cookie") || "")?.[1]
  return value ? decodeURIComponent(value) : null
}

// Upstream's own session cookie: the API and the SPA authorize against it, so the browser needs no
// JWT plumbing. It is derived from the server password, exactly like `opencode pair` does.
function upstreamSession(host: string | undefined): { name: string; value: string } | undefined {
  const password = process.env.OPENCODE_PASSWORD || process.env.OPENCODE_SERVER_PASSWORD
  if (!password) return undefined
  const value = ServerAuth.issueSession({ username: "opencode", password: Option.some(password) })
  if (!value) return undefined
  return { name: ServerAuth.sessionCookieName(host), value }
}

// ── Slack alert on failed login ──
const SLACK_WEBHOOK = typeof process !== "undefined" ? process.env.SLACK_NOTIFICATIONS_WEBHOOK : undefined

async function sendSlackAlert(username: string, reason: string) {
  if (!SLACK_WEBHOOK) return
  const ip = "unknown"
  const text = `:warning: *Failed login attempt*\n• *User:* \`${username}\`\n• *Reason:* ${reason}\n• *Time:* ${new Date().toISOString()}\n• *IP:* ${ip}`
  try {
    await fetch(SLACK_WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    })
  } catch {
    // silently ignore
  }
}

// ── JWT Auth Middleware for Hono ──
// Fork (opencode-lm): resolve the caller from the JWT in the Authorization header or the
// opencode_session cookie. Read directly from the request so no Hono context variable is needed.
function currentUser(c: any): { id: string; username: string; role: string } | null {
  const token = sessionToken(c)
  if (!token) return null
  const session = getSessionByToken(token)
  return session ? session.user : null
}

function requireAuth(c: any) {
  if (!currentUser(c)) return c.json({ error: "Unauthorized" }, 401)
  return null
}

function requireAdmin(c: any) {
  const user = currentUser(c)
  if (!user || user.role !== "admin") return c.json({ error: "Forbidden" }, 403)
  return null
}

export function AuthRoutes(): Hono {
  const app = new Hono()

  app.post("/login", async (c) => {
    const { username, password } = await c.req.json<{ username: string; password: string }>()
    if (!username || !password) return c.json({ error: "Username and password required" }, 400)

    const user = getUserByUsername(username)
    if (!user) {
      sendSlackAlert(username, "User not found")
      return c.json({ error: "Invalid credentials" }, 401)
    }

    if (!verifyPassword(password, user.password_hash)) {
      sendSlackAlert(username, "Invalid password")
      return c.json({ error: "Invalid credentials" }, 401)
    }

    const session = upstreamSession(c.req.header("host"))
    if (!session) return c.json({ error: "Server password is not configured" }, 500)
    createSession(user.id, session.value, ServerAuth.SESSION_COOKIE_SECONDS)
    c.header(
      "Set-Cookie",
      `${session.name}=${session.value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ServerAuth.SESSION_COOKIE_SECONDS}`,
    )

    return c.json({
      user: { id: user.id, username: user.username, role: user.role },
      token: session.value,
    })
  })

  app.get("/me", async (c) => {
    const err = requireAuth(c)
    if (err) return err
    const user = currentUser(c)
    return c.json({ user })
  })

  app.all("/logout", async (c) => {
    const token = sessionToken(c)
    if (token) deleteSession(token)
    const session = upstreamSession(c.req.header("host"))
    if (session) c.header("Set-Cookie", `${session.name}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`)
    if (c.req.method === "GET") return c.redirect("/auth/login")
    return c.json({ ok: true })
  })

  app.get("/session", async (c) => {
    const token = sessionToken(c)
    const session = token ? getSessionByToken(token) : null
    if (!session) return c.json({ user: null }, 401)
    return c.json({ user: session.user })
  })

  app.post("/register", async (c) => {
    const existingCount = countUsers()
    if (existingCount > 0) return c.json({ error: "Registration closed. Contact an admin." }, 403)

    const { username, password } = await c.req.json<{ username: string; password: string }>()
    if (!username || !password) return c.json({ error: "Username and password required" }, 400)
    if (username.length < 3) return c.json({ error: "Username must be at least 3 characters" }, 400)
    if (password.length < 6) return c.json({ error: "Password must be at least 6 characters" }, 400)

    const existing = getUserByUsername(username)
    if (existing) return c.json({ error: "Username already taken" }, 409)

    const role = existingCount === 0 ? "admin" : "member"
    const id = createUser(username, hashPassword(password), role)

    const session = upstreamSession(c.req.header("host"))
    if (!session) return c.json({ error: "Server password is not configured" }, 500)
    createSession(id, session.value, ServerAuth.SESSION_COOKIE_SECONDS)
    const token = session.value
    c.header(
      "Set-Cookie",
      `${session.name}=${session.value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ServerAuth.SESSION_COOKIE_SECONDS}`,
    )

    return c.json({ user: { id, username, role }, token }, 201)
  })

  return app
}

export function UserManagementRoutes(): Hono {
  const app = new Hono()

  app.put("/password", async (c) => {
    const err = requireAuth(c)
    if (err) return err
    const user = currentUser(c) as { id: string }
    const { currentPassword, newPassword } = await c.req.json<{ currentPassword: string; newPassword: string }>()
    if (!currentPassword || !newPassword) return c.json({ error: "Current and new password required" }, 400)
    if (newPassword.length < 6) return c.json({ error: "Password must be at least 6 characters" }, 400)
    const record = getUserById(user.id)
    if (!record) return c.json({ error: "User not found" }, 404)
    if (!verifyPassword(currentPassword, record.password_hash)) return c.json({ error: "Current password is incorrect" }, 403)
    updatePassword(user.id, hashPassword(newPassword))
    return c.json({ ok: true })
  })

  app.put("/:id/password", async (c) => {
    const err = requireAdmin(c)
    if (err) return err
    const id = c.req.param("id")
    const { newPassword } = await c.req.json<{ newPassword: string }>()
    if (!newPassword || newPassword.length < 6) return c.json({ error: "Password must be at least 6 characters" }, 400)
    const target = getUserById(id)
    if (!target) return c.json({ error: "User not found" }, 404)
    updatePassword(id, hashPassword(newPassword))
    return c.json({ ok: true })
  })

  app.get("/", async (c) => {
    const err = requireAdmin(c)
    if (err) return err
    const users = getAllUsers()
    return c.json({ users })
  })

  app.post("/", async (c) => {
    const err = requireAdmin(c)
    if (err) return err
    const { username, password, role } = await c.req.json<{ username: string; password: string; role?: string }>()
    if (!username || !password) return c.json({ error: "Username and password required" }, 400)
    if (username.length < 3) return c.json({ error: "Username must be at least 3 characters" }, 400)
    if (password.length < 6) return c.json({ error: "Password must be at least 6 characters" }, 400)
    const existing = getUserByUsername(username)
    if (existing) return c.json({ error: "Username already taken" }, 409)
    const userRole = role === "admin" ? "admin" : "member"
    const id = createUser(username, hashPassword(password), userRole)
    return c.json({ id, username, role: userRole }, 201)
  })

  app.put("/:id", async (c) => {
    const err = requireAdmin(c)
    if (err) return err
    const id = c.req.param("id")
    const { role } = await c.req.json<{ role: string }>()
    if (role !== "admin" && role !== "member") return c.json({ error: "Role must be 'admin' or 'member'" }, 400)
    const target = getUserById(id)
    if (!target) return c.json({ error: "User not found" }, 404)
    updateUserRole(id, role)
    return c.json({ ok: true })
  })

  app.delete("/:id", async (c) => {
    const err = requireAdmin(c)
    if (err) return err
    const id = c.req.param("id")
    const user = currentUser(c) as { id: string }
    if (id === user.id) return c.json({ error: "Cannot delete yourself" }, 400)
    const target = getUserById(id)
    if (!target) return c.json({ error: "User not found" }, 404)
    deleteUser(id)
    return c.json({ ok: true })
  })

  // ── User data endpoints (survives browser cache clears) ──

  app.get("/data/:key", async (c) => {
    const err = requireAuth(c)
    if (err) return err
    const user = currentUser(c) as { id: string }
    const key = c.req.param("key")
    const value = getUserData(user.id, key)
    return c.json({ value: value ? JSON.parse(value) : null })
  })

  app.put("/data/:key", async (c) => {
    const err = requireAuth(c)
    if (err) return err
    const user = currentUser(c) as { id: string }
    const key = c.req.param("key")
    const { value } = await c.req.json<{ value: any }>()
    setUserData(user.id, key, JSON.stringify(value))
    return c.json({ ok: true })
  })

  app.delete("/data/:key", async (c) => {
    const err = requireAuth(c)
    if (err) return err
    const user = currentUser(c) as { id: string }
    const key = c.req.param("key")
    deleteUserData(user.id, key)
    return c.json({ ok: true })
  })

  return app
}
