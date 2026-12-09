// Runs the real API in this process on a random local port, and talks to it
// like a browser (cookie session, CSRF header). Used by pnpm sample:school
// and the tests.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

export type Api = { base: string; close(): Promise<void> };

export async function startApi(): Promise<Api> {
  const { default: express } = await import("express");
  const { apiErrorHandler, apiRouter } = await import("../../api/router");
  const app = express();
  app.use(express.json());
  app.use("/api", apiRouter, apiErrorHandler);
  const server: Server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return { base, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

export type Reply<T = any> = { status: number; json: T };

/** One browser: keeps its session cookie, and (like the app) sends X-School-Id once it knows its school. */
export class ApiSession {
  cookie = "";
  schoolId: string | null = null;
  constructor(private api: Api) {}

  /** The raw reply, whatever the status. */
  async raw<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
    const h: Record<string, string> = { Accept: "application/json", "X-Requested-With": "dsw", ...headers };
    if (body !== undefined) h["Content-Type"] = "application/json";
    if (this.cookie) h.Cookie = this.cookie;
    if (this.schoolId && !("X-School-Id" in h)) h["X-School-Id"] = this.schoolId;
    const res = await fetch(this.api.base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) this.cookie = setCookie.split(";")[0].endsWith("=") ? "" : setCookie.split(";")[0];
    const json = (await res.json().catch(() => null)) as T;
    return { status: res.status, json };
  }

  /** The reply's JSON; throws with the API's message on any error status. */
  async call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const reply = await this.raw<T & { message?: string }>(method, path, body);
    if (reply.status >= 400) throw new Error(`${method} ${path} → ${reply.status} ${(reply.json as { message?: string } | null)?.message ?? ""}`);
    return reply.json;
  }

  /** Signs in and remembers the user's school (as the app does after /auth/me). */
  async signIn(email: string, password: string) {
    await this.call("POST", "/auth/login", { email, password });
    const me = await this.call("GET", "/auth/me");
    this.schoolId = me.school?.id ?? null;
    return me;
  }
}
