// Fork (opencode-lm): stateless HS256 JWT used by the multi-user login system.
// Secret is derived from OPENCODE_SERVER_PASSWORD so rotating it revokes every token.
import { createHmac } from "node:crypto"

export type TokenPayload = {
  sub: string
  username: string
  role: "admin" | "member"
  iat: number
  exp: number
}

export const JWT_SECRET = process.env.OPENCODE_SERVER_PASSWORD || "opencode-jwt-secret-change-me"
export const JWT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000 // 7 days
export const SESSION_COOKIE = "opencode_session"

function base64url(buf: Buffer): string {
  return buf.toString("base64url")
}

function base64urlDecode(str: string): Buffer {
  return Buffer.from(str, "base64url")
}

export function sign(payload: object): string {
  const header = base64url(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })))
  const body = base64url(Buffer.from(JSON.stringify(payload)))
  const signature = createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest()
  return `${header}.${body}.${base64url(signature)}`
}

export function verify(token: string): TokenPayload | null {
  try {
    const parts = token.split(".")
    if (parts.length !== 3) return null
    const [headerB64, bodyB64, sigB64] = parts
    const expectedSig = createHmac("sha256", JWT_SECRET).update(`${headerB64}.${bodyB64}`).digest()
    const actualSig = base64urlDecode(sigB64)
    if (actualSig.length !== expectedSig.length) return null
    if (!Buffer.from(expectedSig).equals(actualSig)) return null

    const payload = JSON.parse(base64urlDecode(bodyB64).toString("utf8")) as TokenPayload
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload
  } catch {
    return null
  }
}

export function createToken(user: { id: string; username: string; role: string }): string {
  const now = Math.floor(Date.now() / 1000)
  return sign({
    sub: user.id,
    username: user.username,
    role: user.role,
    iat: now,
    exp: now + Math.floor(JWT_MAX_AGE_MS / 1000),
  })
}

export function verifyToken(token: string): TokenPayload | null {
  return verify(token)
}

// Bearer header first, then the session cookie set by /auth/login.
// Accepts either a Headers-like object or a plain lowercase record.
type HeaderSource = Headers | Record<string, string | undefined>

export function extractJWT(headers: HeaderSource): string | null {
  const get = (name: string) =>
    typeof (headers as Headers).get === "function" ? (headers as Headers).get(name) : (headers as Record<string, string | undefined>)[name]
  const bearer = /^Bearer\s+(.+)$/i.exec(get("authorization") ?? "")
  if (bearer) return bearer[1]
  const cookie = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(get("cookie") ?? "")
  if (cookie) return decodeURIComponent(cookie[1])
  return null
}

export * as Jwt from "./jwt"
