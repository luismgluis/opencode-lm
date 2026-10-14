import { Hono } from "hono"
import { hashPassword, verifyPassword } from "./hash"
import {
  countUsers,
  createToken,
  verifyToken,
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
  const authHeader = c.req.header("authorization") || ""
  const cookieHeader = c.req.header("cookie") || ""
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7)
    : cookieHeader.match(/opencode_session=([^;]+)/)?.[1]
  if (!token) return null
  const payload = verifyToken(token)
  if (!payload) return null
  const record = getUserById(payload.sub)
  if (!record) return { id: payload.sub, username: payload.username, role: payload.role }
  return { id: record.id, username: record.username, role: record.role }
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

    const token = createToken({ id: user.id, username: user.username, role: user.role })
    const maxAge = 7 * 24 * 60 * 60

    c.header("Set-Cookie", `opencode_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`)

    return c.json({
      user: { id: user.id, username: user.username, role: user.role },
      token,
    })
  })

  app.get("/me", async (c) => {
    const err = requireAuth(c)
    if (err) return err
    const user = currentUser(c)
    return c.json({ user })
  })

  app.all("/logout", async (c) => {
    c.header("Set-Cookie", "opencode_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0")
    if (c.req.method === "GET") return c.redirect("/auth/login")
    return c.json({ ok: true })
  })

  app.get("/session", async (c) => {
    const authHeader = c.req.header("authorization") || ""
    const cookie = c.req.header("cookie") || ""

    let token: string | undefined
    if (authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7)
    } else {
      const match = cookie.match(/opencode_session=([^;]+)/)
      token = match?.[1]
    }

    if (!token) return c.json({ user: null })

    const payload = verifyToken(token)
    if (!payload) {
      c.header("Set-Cookie", "opencode_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0")
      return c.json({ user: null })
    }

    return c.json({ user: { id: payload.sub, username: payload.username, role: payload.role } })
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

    const token = createToken({ id, username, role })
    const maxAge = 7 * 24 * 60 * 60
    c.header("Set-Cookie", `opencode_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`)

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
