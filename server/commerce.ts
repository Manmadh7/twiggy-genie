import { z } from "zod/v4";
import {
  check,
  dishById,
  storeById,
  travel,
  menu,
  search,
  filters,
  searchInput,
  risk,
  fits,
} from "./catalog";
import { commit, fresh, type Database, type User, type Line } from "./store";

export const steps = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
export const stepMs = 15000;
export function status(
  created: number,
  cancelled: number | null,
  now = Date.now(),
) {
  return cancelled !== null
    ? "CANCELLED"
    : steps[Math.max(0, Math.min(4, Math.floor((now - created) / stepMs)))];
}
const str = z.string(),
  num = z.number(),
  bool = z.boolean();
const dish = z.object({
  id: str,
  restaurant_id: str,
  name: str,
  veg_type: str,
  jain_friendly: bool,
  spice_level: num,
  allergens: z.array(str),
  price: num,
  prep_minutes: num,
  rating: num,
  eta_minutes: num,
});
const restaurant = z.object({
  id: str,
  name: str,
  city: str,
  cuisine: str,
  lat: num,
  lng: num,
  rating: num,
  is_open: bool,
  price_band: num,
  open_hours: str,
  distance_km: num,
  travel_minutes: num,
  dishes: z.array(dish),
});
const cart = z.object({
  items: z.array(dish.extend({ quantity: num, dish_id: str, subtotal: num })),
  restaurant_id: str.nullable(),
  restaurant_name: str.nullable(),
  total: num,
  eta_minutes: num,
  budget: num,
  city: str,
  address: str,
  requires_second_confirmation: bool,
});
const preview = cart.extend({ confirmation_id: str, expires_at: num });
const order = cart.extend({
  order_id: str,
  created_at: num,
  status: z.enum([...steps, "CANCELLED"]),
});
const placed = z.object({
  status: z.enum(["PLACED", "RECONFIRM_REQUIRED"]),
  order_id: str.optional(),
  confirmation_id: str.optional(),
  expires_at: num.optional(),
  total: num,
  message: str,
});
const orderInput = z
  .object({ order_id: str.min(1).max(70).optional() })
  .strict();
const addInput = z
  .object({
    dish_id: str.regex(/^D\d{4}$/),
    quantity: z.number().int().min(0).max(50).optional(),
    restaurant_id: str.optional(),
    mode: z.enum(["add", "set", "swap"]).optional(),
    replace_dish_id: str.optional(),
  })
  .strict();
const menuInput = z.object({ restaurant_id: str, ...filters }).strict();

export function view(u: User, lines = u.state.lines) {
  const p = u.profile,
    constraints = u.state.constraints || {};
  const items = lines.map((line) => {
    const d = dishById.get(line.dish_id);
    check(d, "DISH", "Unknown dish.");
    const r = storeById.get(d.restaurant_id)!;
    check(
      r.city === p.city,
      "CITY",
      "Restaurant is outside your delivery city.",
    );
    check(r.is_open, "CLOSED", "Restaurant is closed.");
    check(
      fits(d, p, constraints),
      "RESTRICTED",
      "This item conflicts with your diet or allergen exclusions.",
    );
    const eta_minutes = d.prep_minutes + travel(r, p).travel_minutes;
    check(
      eta_minutes <= (constraints.max_eta_minutes ?? Infinity),
      "ETA",
      "This dish exceeds your delivery time limit.",
    );
    return {
      ...d,
      allergens: risk(d),
      ...line,
      subtotal: d.price * line.quantity,
      eta_minutes,
    };
  });
  const r = items.length ? storeById.get(items[0].restaurant_id) : null;
  check(
    items.every((i) => i.restaurant_id === r?.id),
    "MIXED",
    "Choose dishes from one restaurant per order.",
  );
  const total = items.reduce((n, i) => n + i.subtotal, 0);
  const budget = Math.min(p.budget, constraints.max_price ?? Infinity);
  check(
    total <= budget,
    "BUDGET",
    "₹" +
      total +
      " exceeds your ₹" +
      budget +
      " limit. Reduce the quantity or change your budget.",
  );
  return {
    items,
    total,
    restaurant_id: r?.id ?? null,
    restaurant_name: r?.name ?? null,
    eta_minutes: Math.max(0, ...items.map((i) => i.eta_minutes)),
    city: p.city,
    address: p.address,
    budget,
    requires_second_confirmation: total > 2000,
  };
}
function modify(u: User, a: z.infer<typeof addInput>) {
  const item = dishById.get(a.dish_id);
  check(item, "DISH", "Unknown dish.");
  check(
    !a.restaurant_id || a.restaurant_id === item.restaurant_id,
    "MISMATCH",
    "Dish does not belong to this restaurant.",
  );
  let lines = u.state.lines.map((line) => ({ ...line }));
  const old = lines.find((l) => l.dish_id === a.replace_dish_id);
  if (a.mode === "swap") {
    check(old, "SWAP", "Which cart item should I replace?");
    lines = lines.filter((l) => l !== old);
  }
  const row = lines.find((l) => l.dish_id === a.dish_id);
  const n = a.quantity ?? (a.mode === "swap" ? old!.quantity : 1);
  check(
    n > 0 || (a.mode === "set" && row),
    "QUANTITY",
    "Set an existing item to zero to remove it.",
  );
  const quantity = (a.mode === "set" ? 0 : (row?.quantity ?? 0)) + n;
  check(quantity <= 50, "QUANTITY", "Limit is 50 of each dish.");
  if (row) row.quantity = quantity;
  else lines.push({ dish_id: a.dish_id, quantity });
  lines = lines.filter((l) => l.quantity > 0);
  const result = view(u, lines);
  u.state = lines.length
    ? { lines, focus: a.dish_id, constraints: u.state.constraints }
    : fresh();
  return result;
}
function makePreview(u: User, chat: boolean, second = false) {
  const result = view(u);
  check(result.items.length, "EMPTY", "Your cart is empty.");
  const id = crypto.randomUUID(),
    expires = Date.now() + 300000;
  u.state.preview = {
    id,
    expires,
    second,
    chat,
    snapshot: JSON.stringify(result),
  };
  return { ...result, confirmation_id: id, expires_at: expires };
}
type OrderRow = {
  id: string;
  created: number;
  cancelled: number | null;
  snapshot: string;
};
function present(record: OrderRow) {
  return order.parse({
    ...JSON.parse(record.snapshot),
    order_id: record.id,
    created_at: record.created,
    status: status(record.created, record.cancelled),
  });
}
export async function history(db: Database, u: User) {
  const rows = await db
    .prepare("SELECT * FROM orders WHERE uid=? ORDER BY created DESC LIMIT 20")
    .bind(u.id)
    .all<OrderRow>();
  return rows.results.map(present);
}
async function findOrder(db: Database, u: User, id?: string) {
  const stmt = id
    ? db.prepare("SELECT * FROM orders WHERE uid=? AND id=?").bind(u.id, id)
    : db
        .prepare(
          "SELECT * FROM orders WHERE uid=? ORDER BY created DESC LIMIT 1",
        )
        .bind(u.id);
  const row = await stmt.first<OrderRow>();
  check(row, "ORDER", "No matching order found.", 404);
  return present(row);
}
type Context = { db: Database; u: User; chat: boolean };
async function place({ db, u, chat }: Context, id: string) {
  const token = u.state.preview;
  check(
    token && token.id === id && token.expires > Date.now(),
    "CONFIRMATION",
    "Preview expired, changed or already used. Preview your cart again.",
  );
  check(
    !chat || token.chat,
    "CONFIRMATION",
    "Review this order in chat first.",
  );
  const current = view(u);
  check(
    token.snapshot === JSON.stringify(current),
    "STALE",
    "Cart changed. Preview again.",
  );
  if (current.total > 2000 && !token.second) {
    const again = makePreview(u, chat, true);
    await commit(db, u);
    return {
      status: "RECONFIRM_REQUIRED" as const,
      total: current.total,
      confirmation_id: again.confirmation_id,
      expires_at: again.expires_at,
      message:
        "Over ₹2,000. Ask again and use this new confirmation ID only after a second yes.",
    };
  }
  const order_id = crypto.randomUUID();
  const insert = db
    .prepare(
      "INSERT INTO orders(id,uid,created,snapshot) SELECT ?,id,?,? FROM users WHERE id=? AND revision=?",
    )
    .bind(order_id, Date.now(), token.snapshot, u.id, u.revision);
  u.state = fresh();
  await commit(db, u, [insert]);
  return {
    status: "PLACED" as const,
    order_id,
    total: current.total,
    message: "Simulated order placed.",
  };
}
async function cancel({ db, u }: Context, id?: string) {
  const result = await findOrder(db, u, id);
  check(
    ["PLACED", "ACCEPTED"].includes(result.status),
    "TOO_LATE",
    "Cancellation is only available before preparation starts.",
  );
  const updated = await db
    .prepare(
      "UPDATE orders SET cancelled=? WHERE id=? AND uid=? AND cancelled IS NULL AND created>?",
    )
    .bind(Date.now(), result.order_id, u.id, Date.now() - 2 * stepMs)
    .run();
  check(
    updated.meta.changes === 1,
    "TOO_LATE",
    "Cancellation window has closed.",
  );
  return { ...result, status: "CANCELLED" as const };
}
function tool<I extends z.ZodObject, O extends z.ZodObject>(
  description: string,
  input: I,
  output: O,
  handler: (ctx: Context, a: z.infer<I>) => unknown,
) {
  return {
    description,
    input,
    output,
    async run(ctx: Context, args: unknown) {
      return output.parse(await handler(ctx, input.parse(args)));
    },
  };
}
export const tools = {
  search_restaurants: tool(
    "Search open restaurants in the delivery city. Returns up to 3 matching dishes per restaurant. Prices are INR. min_rating applies to restaurants.",
    searchInput,
    z.object({
      restaurants: z.array(
        restaurant.extend({ min_price: num, eta_minutes: num }),
      ),
    }),
    ({ u }, a) => ({ restaurants: search(u.profile, a) }),
  ),
  get_menu: tool(
    "Read compatible dishes within the profile budget. Check is_open before ordering.",
    menuInput,
    restaurant,
    ({ u }, a) => {
      const r = storeById.get(a.restaurant_id);
      check(
        r && r.city === u.profile.city,
        "CITY",
        "Unknown restaurant in your city.",
      );
      check(
        !a.min_rating || r.rating >= a.min_rating,
        "RATING",
        "Restaurant is below minimum rating.",
      );
      check(
        !a.cuisine || r.cuisine.toLowerCase().includes(a.cuisine.toLowerCase()),
        "CUISINE",
        "Cuisine does not match.",
      );
      return menu(r, u.profile, a);
    },
  ),
  add_to_cart: tool(
    "Add quantity (default 1). Use mode set for absolute quantity, zero removes. Swap atomically with mode swap and replace_dish_id.",
    addInput,
    cart,
    async ({ u, db }, a) => {
      const result = modify(u, a);
      await commit(db, u);
      return result;
    },
  ),
  view_cart: tool(
    "Get your current items, ETA and total.",
    z.object({}).strict(),
    cart,
    ({ u }) => view(u),
  ),
  preview_order: tool(
    "Get a five-minute, one-use confirmation_id. Show the preview to the user and wait for explicit approval.",
    z.object({}).strict(),
    preview,
    async ({ u, db, chat }) => {
      const result = makePreview(u, chat);
      await commit(db, u);
      return result;
    },
  ),
  place_order: tool(
    "Only after explicit consent. RECONFIRM_REQUIRED means ask again, then use the new confirmation_id.",
    z.object({ confirmation_id: str.min(1).max(80) }).strict(),
    placed,
    (ctx, a) => place(ctx, a.confirmation_id),
  ),
  track_order: tool(
    "Track an order by order_id or your latest order if omitted.",
    orderInput,
    order,
    ({ db, u }, a) => findOrder(db, u, a.order_id),
  ),
  cancel_order: tool(
    "Cancel a placed or accepted order. Omit order_id for your latest order.",
    orderInput,
    order,
    (ctx, a) => cancel(ctx, a.order_id),
  ),
};
export type Name = keyof typeof tools;
export type Result<K extends Name> = z.infer<(typeof tools)[K]["output"]>;
export type Call = <K extends Name>(
  name: K,
  args?: z.input<(typeof tools)[K]["input"]>,
) => Promise<Result<K>>;
