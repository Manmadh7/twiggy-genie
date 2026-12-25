// One private object per account. The same SQLite queries and commerce code
// run on every host. The storage ETag serializes changes across instances.
import { get, put, BlobPreconditionFailedError } from "@vercel/blob";
import { api } from "./server/api";
import { check, Problem } from "./server/catalog";
import { openSqlite } from "./server/sqlite";
import { digest, type Database, type Statement } from "./server/store";

type Row = Record<string, string | number | null>;
const columns = {
  users: ["id", "email", "password", "profile", "state", "revision"],
  sessions: ["digest", "uid", "expires"],
  orders: ["id", "uid", "created", "cancelled", "snapshot"],
};
type Table = keyof typeof columns;
type Snapshot = Record<Table, Row[]>;
type Version = { etag: string; data: Snapshot };
export interface Storage {
  read(key: string): Promise<Version | null>;
  write(key: string, data: Snapshot, previous?: string): Promise<string>;
}
const storage: Storage = {
  async read(key) {
    // The ETag must identify the stored bytes, not an HTTP-compressed variant.
    const value = await get(key, {
      access: "private",
      useCache: false,
      headers: { "Accept-Encoding": "identity" },
    });
    if (!value) return null;
    if (value.statusCode !== 200 || !value.blob.etag)
      throw Error("Missing version");
    const data = (await new Response(value.stream).json()) as Snapshot;
    return { data, etag: value.blob.etag };
  },
  async write(key, data, previous) {
    try {
      const result = await put(key, JSON.stringify(data), {
        access: "private",
        addRandomSuffix: false,
        contentType: "application/octet-stream",
        ...(previous
          ? { allowOverwrite: true, ifMatch: previous }
          : { allowOverwrite: false }),
        ...(key.startsWith("v1/g") ? { ttlDays: 1 } : {}),
      });
      if (!result.etag) throw Error("Missing version");
      return result.etag;
    } catch (err) {
      if (
        err instanceof BlobPreconditionFailedError ||
        /already exists/i.test(String(err))
      )
        throw new Problem(
          "CONFLICT",
          "Cart or session changed. Refresh and try again.",
          409,
        );
      throw err;
    }
  },
};

async function openAccount(
  key: string,
  store: Storage,
  events: boolean,
  fresh: boolean,
) {
  let version = fresh ? null : await store.read(key);
  const { db: local, sql } = openSqlite();
  function restore(data: Snapshot) {
    sql.exec("DELETE FROM orders; DELETE FROM sessions; DELETE FROM users;");
    for (const table of Object.keys(columns) as Table[]) {
      const names = columns[table];
      const insert = sql.prepare(
        `INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`,
      );
      for (const row of data[table]) insert.run(...names.map((n) => row[n]));
    }
  }
  if (version) restore(version.data);
  let etag = version?.etag,
    nextRefresh = Date.now() + 5000,
    failed = false;
  async function flush(statements: Statement[]) {
    check(!failed, "CONFLICT", "Reload the cart.", 409);
    const result = await local.batch(statements);
    if (!result.some((row) => row.meta.changes > 0)) return result;
    const data = {
      users: sql.prepare("SELECT * FROM users").all(),
      sessions: sql
        .prepare("SELECT * FROM sessions WHERE expires > ?")
        .all(Date.now()),
      orders: sql.prepare("SELECT * FROM orders").all(),
    } as Snapshot;
    // Don't acknowledge a mutation to MCP or chat until it is durable.
    try {
      etag = await store.write(key, data, etag);
    } catch (err) {
      failed = true;
      throw err;
    }
    return result;
  }
  class Query implements Statement {
    constructor(readonly query: Statement) {}
    bind(...args: (string | number | null)[]) {
      return new Query(this.query.bind(...args));
    }
    async first<T>() {
      // An open delivery stream must see cancellation from other requests.
      if (events && Date.now() >= nextRefresh) {
        nextRefresh = Date.now() + 5000;
        const latest = await store.read(key);
        if (latest && latest.etag !== etag) {
          restore(latest.data);
          etag = latest.etag;
        }
      }
      return this.query.first<T>();
    }
    all<T>() {
      return this.query.all<T>();
    }
    async run() {
      return (await flush([this.query]))[0];
    }
  }
  const db: Database = {
    prepare: (text) => new Query(local.prepare(text)),
    batch: (queries) => flush(queries.map((q) => (q as Query).query)),
  };
  return {
    db,
    close: () => {
      if (sql.isOpen) sql.close();
    },
  };
}

const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(status === 401
        ? { "WWW-Authenticate": 'Bearer realm="Twiggy"' }
        : {}),
    },
  });

export async function handle(req: Request, store: Storage = storage) {
  const url = new URL(req.url);
  // Vercel also passes the /api/:path* rewrite capture as a query argument.
  // It is routing metadata. Only actual filters should reach the strict schemas.
  if (
    req.method === "GET" &&
    url.pathname.startsWith("/api/") &&
    url.searchParams.has("path")
  ) {
    url.searchParams.delete("path");
    req = new Request(url, { headers: req.headers, signal: req.signal });
  }
  const path = url.pathname.replace(/\/$/, "");
  if (path === "/api/health") return reply({ ok: true, backend: "vercel" });
  const guest = path === "/api/eval/token";
  const issuing =
    req.method === "POST" &&
    (guest || path === "/api/login" || path === "/api/signup");
  let account: string;
  if (issuing) {
    if (guest) account = "g" + crypto.randomUUID().replaceAll("-", "");
    else {
      const input = await req.clone().text();
      if (input.length > 16384)
        return reply({ error: "Request too large." }, 413);
      let email;
      try {
        email = JSON.parse(input)?.email;
      } catch {}
      if (typeof email !== "string")
        return reply({ error: "A valid email is required." }, 400);
      account = "u" + (await digest(email.trim().toLowerCase()));
    }
  } else {
    // A routing prefix selects storage only. The normal session digest,
    // expiry and user checks still authenticate the independent random secret.
    const auth = req.headers
      .get("authorization")
      ?.match(/^Bearer (g[a-f0-9]{32}|u[a-f0-9]{64})\.([a-f0-9-]{72})$/i);
    if (!auth)
      return reply(
        { code: "AUTH", error: "A valid bearer token is required." },
        401,
      );
    account = auth[1];
    const headers = new Headers(req.headers);
    headers.set("Authorization", "Bearer " + auth[2]);
    req = new Request(req, { headers });
  }
  let close: (() => void) | undefined;
  try {
    const ctx = await openAccount(
      "v1/" + account + ".json",
      store,
      path === "/api/events",
      issuing && guest,
    );
    close = ctx.close;
    const response = await api(req, ctx.db);
    if (issuing && response.ok) {
      const payload = (await response.json()) as { token: string };
      return reply({ token: account + "." + payload.token });
    }
    if (
      response.body &&
      response.headers.get("content-type")?.startsWith("text/event-stream")
    ) {
      const reader = response.body.getReader();
      close = undefined;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const { value, done } = await reader.read();
            if (done) {
              ctx.close();
              controller.close();
            } else controller.enqueue(value);
          } catch (err) {
            ctx.close();
            controller.error(err);
          }
        },
        async cancel() {
          await reader.cancel();
          ctx.close();
        },
      });
      return new Response(body, {
        status: response.status,
        headers: response.headers,
      });
    }
    return response;
  } catch (err) {
    console.error(
      "Storage request failed",
      err instanceof Error ? err.name : "unknown",
    );
    return reply({ error: "The store is temporarily unavailable." }, 503);
  } finally {
    close?.();
  }
}

// Vercel supplies the request as the first parameter and a runtime context as the second.
export default { fetch: (req: Request) => handle(req) };
