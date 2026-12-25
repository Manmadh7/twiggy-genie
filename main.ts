import { createServer } from "node:http";
import { Readable } from "node:stream";
import { createReadStream, existsSync, readdirSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { api } from "./server/api";
import { openSqlite } from "./server/sqlite";

if (!existsSync("dist/index.html")) throw Error("Run npm run build first.");
const files = new Map<string, string>();
function index(dir: string) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) index(path);
    else if (item.isFile())
      files.set("/" + relative("dist", path).split(sep).join("/"), path);
  }
}
index("dist");
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".css": "text/css",
  ".js": "application/javascript",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};
const { db } = openSqlite(process.env.DB_PATH || "var/twiggy.sqlite");
const port = Number(process.env.PORT || 3000);
const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'",
  );
  try {
    const url = new URL(req.url || "/", "http://localhost:" + port);
    const path = url.pathname.replace(/^\/genie(?=\/|$)/, "") || "/";
    if (path.startsWith("/api/") || path === "/mcp" || path === "/mcp/") {
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 65536) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const abort = new AbortController();
      res.on("close", () => abort.abort());
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers))
        if (v !== undefined) headers.set(k, String(v));
      // PUBLIC_ORIGIN can be set when deployed behind an HTTPS reverse proxy.
      const origin = process.env.PUBLIC_ORIGIN || "http://localhost:" + port;
      const request = new Request(new URL(path + url.search, origin), {
        method: req.method,
        headers,
        signal: abort.signal,
        body: chunks.length ? new Uint8Array(Buffer.concat(chunks)) : undefined,
      });
      const result = await api(request, db);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      if (!result.body) {
        res.end();
        return;
      }
      const stream = Readable.fromWeb(
        result.body as import("node:stream/web").ReadableStream,
      );
      stream.on("error", () => res.destroy());
      stream.pipe(res);
      return;
    }
    const file = files.get(path === "/" ? "/index.html" : path);
    if (!file || !["GET", "HEAD"].includes(req.method || "")) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader(
      "Content-Type",
      types[extname(file)] || "application/octet-stream",
    );
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(file)
      .on("error", () => res.destroy())
      .pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
});
server.listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log("Twiggy listening on port " + port),
);
