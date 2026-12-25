import assert from "node:assert/strict";
import { connect, token, http } from "./harness";

const key = await token();
const client = await connect(key);
try {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 8);
  console.log("Discovered", tools.map((t) => t.name).join(", "));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    assert.ok(!r.isError, JSON.stringify(r.content));
    return r.structuredContent as Record<string, unknown>;
  };
  await call("search_restaurants", { cuisine: "South Indian" });
  await call("get_menu", { restaurant_id: "R001" });
  await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
  assert.equal((await call("view_cart")).total, 343);
  assert.equal(
    (await client.callTool({ name: "place_order", arguments: {} })).isError,
    true,
  );
  const { confirmation_id } = await call("preview_order");
  const { order_id, status } = await call("place_order", { confirmation_id });
  assert.equal(status, "PLACED");
  assert.ok((await call("track_order", { order_id })).status);
  assert.equal((await call("cancel_order", { order_id })).status, "CANCELLED");
  assert.equal((await http("/api/orders", key)).status, 200);
  console.log("Simulated order placed, tracked and cancelled.");
} finally {
  await client.close();
}
