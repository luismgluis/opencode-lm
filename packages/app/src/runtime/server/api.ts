import { OpenCode, type OpenCodeClient } from "@opencode/client/promise"
import type { ServerConnection } from "@/runtime/server/registry"
import { decode64 } from "@/runtime/persistence/base64"

export function authTokenFromCredentials(input: { password: string }) {
  return btoa(`opencode:${input.password}`)
}

export function authFromToken(token: string | null) {
  const decoded = decode64(token ?? undefined)

  if (!decoded) return
  const separator = decoded.indexOf(":")

  if (separator === -1) return

  return {
    password: decoded.slice(separator + 1),
  }
}

// Fork (opencode-lm): the native multi-user login keeps a JWT in localStorage, so every
// API call is wrapped to carry it (the server also accepts the opencode_session cookie).
export function forkFetch(input: { fetch?: typeof globalThis.fetch }) {
  const base = input.fetch ?? globalThis.fetch
  return (request: Request) => {
    const token = typeof localStorage === "undefined" ? null : localStorage.getItem("opencode_token")
    if (!token) return base(request)
    const headers = new Headers(request.headers)
    if (!headers.has("authorization")) headers.set("authorization", `Bearer ${token}`)
    return base(new Request(request, { headers }))
  }
}

export function createApiForServer(input: {
  server: ServerConnection.HttpBase
  fetch?: typeof globalThis.fetch
}): OpenCodeClient {
  return OpenCode.make({
    baseUrl: input.server.url,
    fetch: forkFetch(input),
    headers: input.server.password
      ? {
          Authorization: `Basic ${authTokenFromCredentials({
            password: input.server.password,
          })}`,
        }
      : undefined,
  })
}

export type ServerApi = OpenCodeClient
