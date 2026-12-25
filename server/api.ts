import { z } from "zod/v4";
import { check, profileSchema } from "./catalog";
import { commit, identify, issue, fresh, type Database } from "./store";
import { problem, remote, type Emit } from "./mcp";
import { history, tools, view, type Name } from "./commerce";
import { respond } from "./agent";

function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(status === 401
        ? { "WWW-Authenticate": 'Bearer realm="Twiggy"' }
        : {}),
    },
  });
}
async function body(req: Request) {
  check(
    req.headers.get("content-type")?.includes("application/json"),
    "JSON",
    "Expected JSON.",
    415,
  );
  const raw = await req.text();
  check(raw.length <= 16384, "SIZE", "Request too large.", 413);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Malformed JSON");
  }
}
function stream(
  req: Request,
  produce: (emit: Emit, alive: () => boolean) => Promise<void>,
) {
  let cancelled = false;
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      async start(ctrl) {
        const alive = () => !cancelled && !req.signal.aborted;
        const emit: Emit = (event, data) => {
          if (alive())
            ctrl.enqueue(
              encoder.encode(
                "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n",
              ),
            );
        };
        try {
          await produce(emit, alive);
        } catch (e) {
          const err = problem(e);
          emit("error", { code: err.code, message: err.message });
        } finally {
          if (!cancelled) ctrl.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    }),
    {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    },
  );
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export async function api(req: Request, db: Database) {
  const url = new URL(req.url),
    path = url.pathname.replace(/\/$/, ""),
    route = path.slice(5);
  const post = req.method === "POST";
  try {
    check(
      Number(req.headers.get("content-length") || 0) <= 65536,
      "SIZE",
      "Request too large.",
      413,
    );
    if (path === "/api/health") return json({ ok: true });
    if (post && ["eval/token", "signup", "login"].includes(route))
      return json(await issue(db, route, await body(req)));
    const { user: u, key } = await identify(db, req);
    if (path === "/mcp") {
      const origin = req.headers.get("origin");
      check(
        !origin ||
          origin === url.origin ||
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin),
        "ORIGIN",
        "Invalid origin.",
        403,
      );
      return await remote(req, db, u);
    }
    if (route === "chat/reset" && post) {
      // Preserve the real cart and its restrictions, discard conversational context.
      u.state = { lines: u.state.lines, constraints: u.state.constraints };
      await commit(db, u);
      return json({ ok: true });
    }
    if (route === "logout" && post) {
      await db.prepare("DELETE FROM sessions WHERE digest=?").bind(key).run();
      return json({ ok: true });
    }
    if (route === "profile" && ["PUT", "PATCH"].includes(req.method)) {
      u.profile = profileSchema.parse(
        req.method === "PUT"
          ? await body(req)
          : { ...u.profile, ...(await body(req)) },
      );
      u.state = fresh();
      await commit(db, u);
      return json(u.profile);
    }
    if (route === "profile" && req.method === "GET")
      return json({ profile: u.profile, email: u.email });
    if (route === "orders" && req.method === "GET")
      return json({ orders: await history(db, u) });
    if (route === "state" && req.method === "GET") {
      return json({
        profile: u.profile,
        email: u.email,
        cart: view(u),
        orders: await history(db, u),
        confirm:
          !!u.state.preview?.chat && u.state.preview.expires > Date.now(),
        second: !!u.state.preview?.second,
      });
    }
    if (route === "chat" && post) {
      const { message } = z
        .object({ message: z.string().trim().min(1).max(800) })
        .parse(await body(req));
      return stream(req, async (emit) => {
        const answer = await respond(db, u, message, emit);
        for (const token of answer.match(/\S+\s*/g) ?? []) {
          emit("delta", token);
          // Flush in small increments even when no external model is needed.
          await wait(12);
        }
        emit("done", {
          cart: view(u),
          confirm: !!u.state.preview?.chat,
          second: !!u.state.preview?.second,
        });
      });
    }
    if (route === "events" && req.method === "GET") {
      const id = url.searchParams.get("order_id") ?? undefined;
      return stream(req, async (emit, alive) => {
        let previous = "";
        for (let i = 0; i < 36 && alive(); i++) {
          const order = await tools.track_order.run(
            { db, u, chat: false },
            { order_id: id },
          );
          if (order.status !== previous) {
            emit("order", order);
            previous = order.status;
          }
          if (["CANCELLED", "DELIVERED"].includes(order.status)) break;
          await wait(2000);
        }
      });
    }
    // REST aliases and the direct typed commerce API share the MCP implementations.
    const aliases: Record<string, Name> = {
      "GET restaurants": "search_restaurants",
      "GET cart": "view_cart",
      "POST cart": "add_to_cart",
      "POST orders/preview": "preview_order",
      "POST orders": "place_order",
    };
    const menu = route.match(/^restaurants\/(R\d{3})\/menu$/);
    const tracking =
      route === "orders/preview"
        ? null
        : route.match(/^orders\/([^/]+)(\/cancel)?$/);
    const name =
      menu && !post
        ? "get_menu"
        : tracking
          ? post && tracking[2]
            ? "cancel_order"
            : !post
              ? "track_order"
              : null
          : (aliases[req.method + " " + route] ??
            (post && route.startsWith("tools/") ? route.slice(6) : null));
    check(
      name && Object.hasOwn(tools, name),
      "NOT_FOUND",
      "Unknown endpoint.",
      404,
    );
    const args = post
      ? await body(req)
      : Object.fromEntries(
          Array.from(url.searchParams).map(([k, v]) => [
            k,
            /^(?:max_|min_|limit)/.test(k)
              ? Number(v)
              : /^(veg|open_only)$/.test(k)
                ? v === "true"
                : k === "exclude_allergens"
                  ? v.split(",")
                  : v,
          ]),
        );
    if (menu) args.restaurant_id = menu[1];
    if (tracking) args.order_id = tracking[1];
    const data = await tools[name as Name].run({ db, u, chat: false }, args);
    return json(data);
  } catch (e) {
    if (e instanceof Error && e.message === "Malformed JSON")
      return json({ error: "Invalid JSON." }, 400);
    const { code, message, status } = problem(e);
    return json({ code, error: message }, status);
  }
}
