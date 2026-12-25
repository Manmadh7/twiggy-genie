import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { api } from "../server/api";
import { openSqlite } from "../server/sqlite";

const origin = process.env.BASE_URL || "http://localhost:3030";
export const { db, sql } = openSqlite();
export const send: typeof fetch = async (url, init) => {
  const req = new Request(url, init);
  return process.env.BASE_URL ? fetch(req) : api(req, db);
};
export async function http(
  path: string,
  token?: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
) {
  return send(origin + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
}
export async function token(
  profile: unknown = {
    city: "Bengaluru",
    diet: "veg",
    allergens: [],
    budget: 500,
  },
) {
  const response = await http("/api/eval/token", undefined, profile);
  if (!response.ok) throw Error("Token request failed " + response.status);
  return ((await response.json()) as { token: string }).token;
}
export async function connect(token: string) {
  const client = new Client({ name: "twiggy-test", version: "1.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      fetch: send,
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  return client;
}
export async function chat(token: string, message: string) {
  const res = await http("/api/chat", token, { message });
  if (!res.ok) throw Error(await res.text());
  const frames = (await res.text())
    .trim()
    .split("\n\n")
    .map((block) => {
      const [name, line] = block.split("\n");
      return { key: name.slice(7), data: JSON.parse(line.slice(6)) };
    });
  const answer = frames
    .filter((f) => f.key === "delta")
    .map((f) => f.data)
    .join("");
  const calls = frames
    .filter((f) => f.key === "tool" && f.data.phase === "start")
    .map((f) => f.data.name);
  return {
    answer,
    calls,
    error: frames.find((f) => f.key === "error")?.data,
    done: frames.find((f) => f.key === "done")?.data,
  };
}
