import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, type Storage } from "./vercel-entry";
import { Problem } from "./server/catalog";

const profile = { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 };
function setup() {
  type Version = NonNullable<Awaited<ReturnType<Storage["read"]>>>;
  const snapshots = new Map<string, Version>();
  const memory: Storage = {
    async read(key) {
      return structuredClone(snapshots.get(key) ?? null);
    },
    async write(key, data, previous) {
      if (snapshots.get(key)?.etag !== previous)
        throw new Problem("CONFLICT", "Already modified.", 409);
      const etag = crypto.randomUUID();
      snapshots.set(key, { data: structuredClone(data), etag });
      return etag;
    },
  };
  return (path: string, token?: string, body?: unknown) =>
    handle(
      new Request("https://demo.example/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify(body),
      }),
      memory,
    );
}

test("serverless checkout has a single winner across separate SQLite instances", async () => {
  const request = setup();
  const { token } = await (
    await request("eval/token", undefined, profile)
  ).json();
  const other = await (await request("eval/token", undefined, profile)).json();
  assert.equal(
    (
      await request(
        "state",
        other.token.split(".")[0] + "." + token.split(".")[1],
      )
    ).status,
    401,
  );
  assert.equal(
    (await request("cart", token, { dish_id: "D0001" })).status,
    200,
  );
  const { confirmation_id } = await (
    await request("orders/preview", token, {})
  ).json();
  assert.ok(confirmation_id);
  const run = () => request("orders", token, { confirmation_id });
  const attempts = await Promise.all([run(), run()]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await run()).ok, false);
  const { orders, cart } = await (await request("state", token)).json();
  assert.equal(orders.length, 1);
  assert.equal(cart.total, 0);
  const url = "orders/" + orders[0].order_id;
  assert.equal((await request(url, other.token)).status, 404);
  assert.equal((await request(url + "/cancel", token, {})).status, 200);
  assert.equal((await (await request(url, token)).json()).status, "CANCELLED");
});

test("serverless login, logout, chat and account state survive fresh instances", async () => {
  const request = setup();
  const form = {
    email: "demo@example.org",
    password: crypto.randomUUID(),
    profile,
  };
  const { token } = await (await request("signup", undefined, form)).json();
  assert.equal((await request("signup", undefined, form)).status, 409);
  const chat = await request("chat", token, { message: "Order a masala dosa" });
  assert.match(await chat.text(), /event: done/);
  const total = (await (await request("cart", token)).json()).total;
  assert.ok(total > 0);
  assert.ok((await request("logout", token, {})).ok);
  assert.equal((await request("cart", token)).status, 401);
  const second = await (
    await request("login", undefined, { ...form, email: " DEMO@example.org " })
  ).json();
  assert.notEqual(token, second.token);
  assert.equal(
    (await (await request("cart", second.token)).json()).total,
    total,
  );
});

test("Vercel route metadata is removed without dropping legitimate GET filters", async () => {
  const request = setup();
  const { token } = await (
    await request("eval/token", undefined, profile)
  ).json();
  assert.equal((await request("cart?path=cart", token)).status, 200);
  const results = await request(
    "restaurants?path=restaurants&max_price=10",
    token,
  );
  assert.equal(results.status, 200);
  assert.equal((await request("cart?path=cart&bogus=1", token)).status, 400);
});
