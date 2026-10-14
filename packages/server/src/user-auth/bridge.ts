// Fork (opencode-lm): bridge the Hono-based multi-user auth app into the Effect
// HTTP pipeline. The server itself uses upstream's Effect HttpApi; the login,
// registration, admin and user-management surface is still Hono, so those paths
// are dispatched here before the API or the embedded UI sees them.
import { Hono } from "hono"
import { Effect } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { AuthRoutes, UserManagementRoutes } from "./routes"
import { AuthPagesRoutes } from "./pages"
import { Jwt } from "./jwt"

const app = new Hono()
app.route("/auth", AuthRoutes())
app.route("/auth", AuthPagesRoutes())
app.route("/api/users", UserManagementRoutes())

export function isAuthPath(pathname: string) {
  return (
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    pathname === "/api/users" ||
    pathname.startsWith("/api/users/")
  )
}

export function authRequest(request: HttpServerRequest.HttpServerRequest) {
  return Effect.promise<HttpServerResponse.HttpServerResponse>(async () => {
    const url = new URL(request.url, "http://localhost")
    const headers = new Headers()
    for (const [key, value] of Object.entries(request.headers)) if (typeof value === "string") headers.set(key, value)
    const init: RequestInit = { method: request.method, headers }
    if (request.method !== "GET" && request.method !== "HEAD") {
      const text = await Effect.runPromise(request.text as Effect.Effect<string>)
      if (text) init.body = text
    }
    const response = await app.fetch(new Request(url, init))
    return HttpServerResponse.text(await response.text(), {
      status: response.status as HttpServerResponse.HttpServerResponse["status"],
      headers: Object.fromEntries(response.headers.entries()),
    })
  })
}

/** A request that carries a valid fork JWT (Bearer header or session cookie). */
export function hasValidJwt(request: HttpServerRequest.HttpServerRequest) {
  const token = Jwt.extractJWT(request.headers)
  return token !== null && Jwt.verifyToken(token) !== null
}

export * as UserAuth from "./bridge"
