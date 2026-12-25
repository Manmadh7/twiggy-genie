import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod/v4";
import { Problem, check } from "./catalog";
import { tools, type Name, type Call } from "./commerce";
import type { Database, User } from "./store";

function schema(s: z.ZodObject) {
  const { $schema, ...shape } = z.toJSONSchema(s, { target: "draft-7" });
  return { ...shape, type: "object" as const };
}
export const definitions = Object.entries(tools).map(([name, t]) => ({
  name,
  description: t.description,
  inputSchema: schema(t.input),
  outputSchema: schema(t.output),
}));
export function problem(e: unknown) {
  if (e instanceof Problem) return e;
  if (e instanceof z.ZodError)
    return new Problem(
      "INPUT",
      e.issues
        .map((i) => i.path.join(".") + " " + i.message)
        .join(", ")
        .slice(0, 300),
    );
  console.error("Request failed", e instanceof Error ? e.name : "internal");
  return new Problem("INTERNAL", "Please try again in a moment.", 500);
}
function create(db: Database, u: User, chat: boolean) {
  const server = new Server(
    { name: "twiggy-commerce", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: definitions,
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      check(Object.hasOwn(tools, params.name), "TOOL", "Unknown tool");
      const result = await tools[params.name as Name].run(
        { db, u, chat },
        params.arguments ?? {},
      );
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: result,
      };
    } catch (e) {
      const { code, message } = problem(e);
      return {
        isError: true,
        content: [{ type: "text", text: code + ": " + message }],
      };
    }
  });
  return server;
}
export async function remote(request: Request, db: Database, u: User) {
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const server = create(db, u, false);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 65536,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
export type Emit = (event: string, data: unknown) => void;
export async function withTools<T>(
  db: Database,
  u: User,
  emit: Emit,
  fn: (call: Call) => Promise<T>,
) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = create(db, u, true),
    client = new Client({ name: "genie", version: "1.0.0" });
  await server.connect(a);
  await client.connect(b);
  const call: Call = async (name, args) => {
    const start = Date.now();
    emit("tool", {
      name,
      phase: "start",
      args: name === "place_order" ? {} : args,
    });
    const response = await client.callTool({ name, arguments: args ?? {} });
    emit("tool", {
      name,
      phase: response.isError ? "failed" : "done",
      ms: Date.now() - start,
    });
    if (response.isError) {
      const msg = String((response.content as { text: string }[])[0].text);
      throw new Problem(msg.split(":")[0], msg.slice(msg.indexOf(":") + 2));
    }
    return response.structuredContent as never;
  };
  try {
    return await fn(call);
  } finally {
    await client.close();
    await server.close();
  }
}
