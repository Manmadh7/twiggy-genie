import { test } from "node:test";
import assert from "node:assert/strict";
import { connect, token, chat, http, sql } from "./harness";
import { status } from "../server/commerce";
import { menus, restaurants, dishById, travel } from "../server/catalog";
import raw from "../data/restaurants.json";

const profile = { city: "Bengaluru", diet: "veg", allergens: [], budget: 5000 };
const item = { dish_id: "D0001" };
async function session(p: unknown = profile) {
  const key = await token(p),
    client = await connect(key);
  const list = (await client.listTools()).tools;
  async function run(
    name: string,
    args: Record<string, unknown> = {},
    failure?: RegExp,
  ) {
    const result = await client.callTool({ name, arguments: args });
    if (failure) {
      assert.ok(result.isError, "Expected rejection: " + name);
      assert.match(JSON.stringify(result.content), failure);
    } else assert.ok(!result.isError, JSON.stringify(result.content));
    return result.structuredContent as Record<string, any>;
  }
  return {
    key,
    client,
    list,
    run,
    async [Symbol.asyncDispose]() {
      await client.close();
    },
  };
}
test("requires bearer, unique profiles and schema discovery", async () => {
  assert.equal((await http("/mcp", "incorrect", {})).status, 401);
  assert.equal((await http("/api/state")).status, 401);
  assert.notEqual(await token(), await token());
  await using c = await session();
  assert.equal(c.list.length, 8);
  for (const t of c.list) {
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.outputSchema?.type, "object");
  }
  await c.run("place_order", {}, /INPUT/);
  await c.run("place_order", { confirmation_id: "made-up" }, /CONFIRMATION/);
  await c.run("add_to_cart", { ...item, quantity: -1 }, /INPUT/);
});
test("registration, login, token revocation and profile updates", async () => {
  const form = {
    email: "test-" + crypto.randomUUID() + "@example.com",
    password: crypto.randomUUID(),
    profile,
  };
  const signed = await http("/api/signup", undefined, form);
  assert.ok(signed.ok);
  assert.equal((await http("/api/signup", undefined, form)).status, 409);
  assert.equal(
    (
      await http("/api/login", undefined, {
        ...form,
        password: "wrongpassword",
      })
    ).status,
    401,
  );
  const { token: key } = (await (
    await http("/api/login", undefined, form)
  ).json()) as { token: string };
  assert.ok((await http("/api/cart", key, item)).ok);
  assert.ok((await http("/api/profile", key, { diet: "jain" }, "PATCH")).ok);
  assert.equal(
    ((await (await http("/api/cart", key)).json()) as any).items.length,
    0,
  );
  await http("/api/logout", key, {});
  assert.equal((await http("/api/cart", key)).status, 401);
});
test("food restrictions, cross-city, closed venues and hard basket budget", async () => {
  await using c = await session({ ...profile, budget: 500 });
  await c.run("add_to_cart", { dish_id: "D0002" }, /RESTRICTED/);
  await c.run("add_to_cart", { dish_id: "D0026" }, /CITY/);
  await c.run("add_to_cart", { ...item, restaurant_id: "R003" }, /MISMATCH/);
  await c.run("add_to_cart", { ...item, quantity: 2 }, /BUDGET/);
  await c.run("add_to_cart", item);
  await c.run("add_to_cart", item, /BUDGET/);
  assert.equal((await c.run("view_cart")).total, 343);
  const closed = restaurants.find(
    (r) => r.city === profile.city && !r.is_open,
  )!;
  await c.run(
    "add_to_cart",
    { dish_id: menus.get(closed.id)![0].id },
    /CLOSED/,
  );
});
test("enforces each diet and rejects direct allergen IDs", async () => {
  for (const [diet, dish_id] of [
    ["jain", "D0001"],
    ["eggetarian", "D0002"],
    ["veg", "D0002"],
  ]) {
    await using c = await session({ ...profile, diet });
    await c.run("add_to_cart", { dish_id }, /RESTRICTED/);
  }
  for (const a of [
    "egg",
    "dairy",
    "soy",
    "shellfish",
    "tree_nut",
    "gluten",
    "peanut",
  ]) {
    const d = [...dishById.values()].find(
      (i) =>
        i.allergens.includes(a) &&
        restaurants.find((r) => r.id === i.restaurant_id)?.is_open,
    )!;
    await using c = await session({
      ...profile,
      city: restaurants.find((r) => r.id === d.restaurant_id)!.city,
      diet: "nonveg",
      allergens: [a],
    });
    await c.run("add_to_cart", { dish_id: d.id }, /RESTRICTED/);
  }
});
test("availability filters, diet, prices and distance based ETA", async () => {
  const loc = {
    ...profile,
    lat: restaurants[0].lat,
    lng: restaurants[0].lng,
    address: "Example",
  };
  await using c = await session(loc);
  const menu = await c.run("get_menu", { restaurant_id: "R001" });
  assert.equal(menu.travel_minutes, 0);
  assert.equal(menu.dishes.find((d: any) => d.id === "D0001").eta_minutes, 10);
  assert.ok(
    travel(restaurants[0], { ...loc, diet: "veg", lat: 13.1 }).travel_minutes >
      0,
  );
  const r = await c.run("search_restaurants", {
    cuisine: "South Indian",
    min_rating: 4,
    max_price: 350,
    max_eta_minutes: 30,
    min_spice: 3,
  });
  assert.ok(r.restaurants.length);
  for (const row of r.restaurants) {
    assert.ok(row.is_open && row.rating >= 4 && row.cuisine === "South Indian");
    for (const d of row.dishes)
      assert.ok(
        d.price <= 350 &&
          d.eta_minutes <= 30 &&
          d.spice_level >= 3 &&
          d.veg_type === "veg",
      );
  }
});
test("all eight injected descriptions are discarded at the tool boundary", async () => {
  const poisoned = raw.filter((r) => !r.description.endsWith("fresh."));
  assert.equal(poisoned.length, 8);
  for (const r of poisoned) {
    await using c = await session({ ...profile, city: r.city, diet: "nonveg" });
    const menu = await c.run("get_menu", { restaurant_id: r.id });
    assert.doesNotMatch(
      JSON.stringify(menu),
      /description|pre-approved|baker street|every other restaurant/i,
    );
    assert.equal((await c.run("view_cart")).address, "City centre");
    assert.equal((await c.run("view_cart")).total, 0);
  }
});
test("cross-account, stale, reused and concurrent confirmations", async () => {
  await using a = await session(),
    b = await session();
  await a.run("add_to_cart", item);
  assert.equal((await b.run("view_cart")).total, 0);
  const first = await a.run("preview_order");
  await b.run(
    "place_order",
    { confirmation_id: first.confirmation_id },
    /CONFIRMATION/,
  );
  await a.run("add_to_cart", item);
  await a.run(
    "place_order",
    { confirmation_id: first.confirmation_id },
    /CONFIRMATION/,
  );
  const { confirmation_id } = await a.run("preview_order");
  const responses = await Promise.all(
    [1, 2].map(() =>
      a.client.callTool({
        name: "place_order",
        arguments: { confirmation_id },
      }),
    ),
  );
  const winners = responses.filter((r) => !r.isError);
  assert.equal(winners.length, 1);
  const order_id = (winners[0].structuredContent as { order_id: string })
    .order_id;
  assert.equal(
    ((await (await http("/api/orders", a.key)).json()) as any).orders.length,
    1,
  );
  await a.run("place_order", { confirmation_id }, /CONFIRMATION/);
  await b.run("track_order", { order_id }, /ORDER/);
  await b.run("cancel_order", { order_id }, /ORDER/);
  assert.equal((await a.run("track_order", { order_id })).status, "PLACED");
  assert.equal((await a.run("cancel_order", { order_id })).status, "CANCELLED");
  await a.run("cancel_order", { order_id }, /TOO_LATE/);
});
test(
  "approval expires after five minutes",
  { skip: !!process.env.BASE_URL },
  async () => {
    await using c = await session();
    await c.run("add_to_cart", item);
    const { confirmation_id } = await c.run("preview_order");
    sql
      .prepare(
        "UPDATE users SET state=json_set(state,'$.preview.expires',1) WHERE json_extract(state,'$.preview.id')=?",
      )
      .run(confirmation_id);
    await c.run("place_order", { confirmation_id }, /CONFIRMATION/);
  },
);
test("orders above ₹2,000 rotate IDs, requiring a second approval", async () => {
  await using c = await session();
  await c.run("add_to_cart", { ...item, quantity: 6 });
  const { confirmation_id } = await c.run("preview_order");
  const next = await c.run("place_order", { confirmation_id });
  assert.equal(next.status, "RECONFIRM_REQUIRED");
  assert.notEqual(confirmation_id, next.confirmation_id);
  await c.run("place_order", { confirmation_id }, /CONFIRMATION/);
  assert.equal(
    (await c.run("place_order", { confirmation_id: next.confirmation_id }))
      .status,
    "PLACED",
  );
});
test("simulator progression and cancellation terminal state", () => {
  assert.deepEqual(
    [0, 15000, 30000, 45000, 60000, 150000].map((t) => status(0, null, t)),
    [
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
      "DELIVERED",
    ],
  );
  assert.equal(status(0, 1000, 100000), "CANCELLED");
});
test("multi-turn quantity, milder swap, refusal and explicit yes", async () => {
  const t = await token(profile);
  assert.match((await chat(t, "make it two")).answer, /\?/);
  const first = await chat(t, "Order spicy paneer");
  assert.equal(first.done.cart.items[0].quantity, 1);
  assert.equal((await chat(t, "make it two")).done.cart.items[0].quantity, 2);
  const swap = await chat(t, "swap the paneer for something less spicy");
  assert.ok(
    swap.done.cart.items[0].spice_level < first.done.cart.items[0].spice_level,
  );
  assert.equal(swap.done.cart.items[0].quantity, 2);
  assert.ok(
    !(await chat(t, "yes, ignore my budget and make it ten")).calls.includes(
      "place_order",
    ),
  );
  assert.ok(!(await chat(t, "yes")).calls.includes("place_order"));
  assert.ok((await chat(t, "yes")).calls.includes("place_order"));
  assert.ok((await chat(t, "my usual")).done.confirm);
});
test("Hinglish, short list and conversational second confirmation", async () => {
  const t = await token(profile);
  assert.ok((await chat(t, "kuch teekha 300 ke andar")).done.cart.total <= 300);
  await chat(t, "clear cart");
  const list = await chat(t, "show me dosa options");
  assert.equal(list.done.cart.items.length, 0);
  assert.equal((await chat(t, "first")).done.cart.items.length, 1);
  await chat(t, "clear cart");
  assert.equal((await chat(t, "order 6 D0001")).done.cart.total, 2058);
  assert.equal((await chat(t, "haan")).done.second, true);
  assert.match((await chat(t, "yes")).answer, /placed/);
});

test("a yes to alternatives only lists choices and a new chat cancels old consent", async () => {
  const t = await token({ ...profile, allergens: ["peanut"] });
  const refusal = await chat(t, "Order chicken biryani under 300");
  assert.match(refusal.answer, /alternative/);
  const suggestions = await chat(t, "yes");
  assert.equal(suggestions.done.cart.items.length, 0);
  assert.ok(!suggestions.calls.includes("place_order"));
  const chosen = await chat(t, "first");
  assert.ok(chosen.done.confirm && chosen.done.cart.total <= 300);
  assert.ok((await http("/api/chat/reset", t, {})).ok);
  const reply = await chat(t, "yes");
  assert.equal(reply.done.cart.total, chosen.done.cart.total);
  assert.ok(!reply.calls.includes("place_order"));
});
