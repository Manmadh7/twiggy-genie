import {
  allergies,
  fits,
  dishById,
  restaurants,
  type Filters,
} from "./catalog";
import { commit, fresh, type Database, type User } from "./store";
import { history, view, type Call, type Result } from "./commerce";
import { withTools, type Emit } from "./mcp";

const intentDishes = [
  ...new Set(
    [...dishById.values()].map((d) => d.name.split(" (")[0].toLowerCase()),
  ),
]
  .concat([
    "chicken biryani",
    "chicken",
    "paneer",
    "dosa",
    "idli",
    "biryani",
    "rice",
    "noodles",
    "prawn",
    "salad",
    "vada",
    "chaat",
    "khichdi",
    "dal",
    "paratha",
    "brownie",
    "custard",
    "jamun",
    "manchurian",
    "fish",
    "mutton",
    "roll",
    "chole",
    "upma",
    "puri",
  ])
  .sort((a, b) => b.length - a.length);
const cuisines = [...new Set(restaurants.map((r) => r.cuisine.toLowerCase()))];
const counts: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
};
const units = "one|two|three|four|five|ten|ek|do|teen|\\d{1,3}";
const money = (n: number) => "₹" + n.toLocaleString("en-IN");
const question =
  "What would you like to eat — something spicy, a light meal or a dessert?";
const yes =
  /^(yes|yes please|confirm|confirm order|yes[, ]+place (it|the order)|haan|ha|haan ji|kar do|place it)[.! ]*$/;
const simple = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/biryanis?|biriyanis?/g, "biryani")
    .replace(/\bteekha\b|\btikha\b/g, "spicy")
    .replace(/\bmeetha\b/g, "dessert")
    .replace(/\bjaldi\b/g, "in 30 minutes")
    .replace(/\bwithout milk\b/g, "without dairy")
    .replace(/\bgroundnuts?\b/g, "peanut")
    .replace(/\bsoya\b/g, "soy")
    .replace(/\banda\b/g, "egg")
    .replace(/\btree[ -]nuts?\b/g, "tree_nut");

function extract(text: string) {
  const f: Filters = {};
  const rupees =
    text.match(
      /(?:under|below|within|up to|max(?:imum)?|budget(?: of)?|less than|₹|rs\.?)\s*(?:₹|rs\.?)?\s*(\d+)(?!\d)(?!\s*min)/,
    ) || text.match(/(\d+)\s*(?:rupees|rs\b|ke andar|se kam)/);
  if (rupees) f.max_price = Number(rupees[1]);
  const mins = text.match(/(\d+)\s*min/);
  if (mins) f.max_eta_minutes = Number(mins[1]);
  const rating = text.match(
    /(?:rating|rated|stars?)\s*(?:above|over|at least)?\s*(\d(?:\.\d)?)|(\d(?:\.\d)?)\+?\s*stars?/,
  );
  if (rating) f.min_rating = Number(rating[1] || rating[2]);
  if (/\bjain\b/.test(text)) f.diet = "jain";
  else if (
    /\b(veg|vegetarian|pure veg)\b/.test(text) &&
    !/\bnon[ -]?veg/.test(text)
  )
    f.diet = "veg";
  else if (/eggetarian/.test(text)) f.diet = "eggetarian";
  if (/mild|not spicy|less spicy|low spice|no spice|kam mirch/.test(text))
    f.max_spice = 2;
  else if (/spicy|hot\b|extra spice/.test(text))
    f.min_spice = /very|extra/.test(text) ? 5 : 4;
  const excludes = allergies.filter((a) =>
    new RegExp(
      "(?:no |without |allerg|avoid |free of |bina )[^.!?]{0,40}\\b" +
        a +
        "s?\\b|\\b" +
        a +
        "s?[ -]free",
    ).test(text),
  );
  if (/(no|without|allergic to) nuts?\b/.test(text))
    excludes.push("peanut", "tree_nut");
  if (excludes.length) f.exclude_allergens = excludes;
  const target = text
    .split(/\bswap .+? for |\breplace .+? with /)
    .at(-1)!
    .replace(
      /(?:no |without |avoid |allergic to |bina )(?:peanuts?|tree_nut|dairy|eggs?|fish|soy|gluten|shellfish)\b/g,
      "",
    )
    .replace(/\b(egg|fish)[ -]free\b/g, "");
  const phrase = intentDishes.find((d) =>
    new RegExp("\\b" + d + "s?\\b").test(target),
  );
  const store = restaurants.find(
    (r) =>
      new RegExp("\\b" + r.name.toLowerCase() + "\\b").test(text) ||
      text.includes(r.id.toLowerCase()),
  );
  if (store) f.restaurant_id = store.id;
  if (phrase) f.query = phrase;
  else if (/dessert|sweet|mithai/.test(target)) f.cuisine = "desserts";
  else f.cuisine = cuisines.find((c) => target.includes(c));
  if (f.cuisine === undefined) delete f.cuisine;
  return f;
}
function quantity(s: string) {
  const q = s.match(
    new RegExp(
      "(?:^|\\b(?:order|get|add|make it|for|send|want|bring me|make that|change to)\\s+)(" +
        units +
        ")\\b(?!\\s*(?:min|star|rupees|rs|ke andar|se kam))",
    ),
  );
  return q ? (counts[q[1]] ?? Number(q[1])) : undefined;
}
function previewText(c: Result<"preview_order">) {
  return (
    c.items.map((i) => i.quantity + " × " + i.name).join(", ") +
    " from " +
    c.restaurant_name +
    " · " +
    money(c.total) +
    " · " +
    c.eta_minutes +
    " min to " +
    c.address +
    ", " +
    c.city +
    ". " +
    (c.requires_second_confirmation
      ? "Over ₹2,000, so I’ll need two confirmations. "
      : "") +
    "Place this order? Say “yes” to confirm."
  );
}
function combine(a: Filters = {}, b: Filters = {}) {
  const f = { ...a, ...b };
  f.exclude_allergens = [
    ...new Set([
      ...(a.exclude_allergens || []),
      ...(b.exclude_allergens || []),
    ]),
  ];
  if (a.diet === "jain" || b.diet === "jain") f.diet = "jain";
  else if (a.diet === "veg" || b.diet === "veg") f.diet = "veg";
  if (a.max_price && b.max_price)
    f.max_price = Math.min(a.max_price, b.max_price);
  if (a.max_eta_minutes && b.max_eta_minutes)
    f.max_eta_minutes = Math.min(a.max_eta_minutes, b.max_eta_minutes);
  return f;
}

export async function respond(
  db: Database,
  u: User,
  message: string,
  emit: Emit,
) {
  let text = simple(message);
  const p = u.profile;
  const alternative = u.state.alternative && yes.test(text);
  if (alternative) text = "show compatible meal options";
  return withTools(db, u, emit, async (call: Call) => {
    const preview = async () => previewText(await call("preview_order"));
    const change = async (args: {
      dish_id: string;
      quantity: number;
      mode?: "set" | "swap";
      replace_dish_id?: string;
    }) => {
      await call("add_to_cart", args);
      return u.state.lines.length ? preview() : "Your cart is empty.";
    };
    if (yes.test(text)) {
      const id = u.state.preview?.chat && u.state.preview.id;
      if (!id) return u.state.lines.length ? preview() : question;
      const result = await call("place_order", { confirmation_id: id });
      if (result.status === "RECONFIRM_REQUIRED")
        return (
          "This order costs " +
          money(result.total) +
          ", above ₹2,000. Confirm again by saying “yes”?"
        );
      return (
        "Order placed for " +
        money(result.total) +
        "! I’ll keep you updated here."
      );
    }

    // Only a direct reply to a current preview may authorize checkout.
    if (u.state.preview || u.state.alternative) {
      delete u.state.preview;
      delete u.state.alternative;
      await commit(db, u);
    }
    if (/^(no|no thanks|nahi|stop|don’t order|don't order)[.! ]*$/.test(text))
      return "No order placed. You can edit your cart or clear it.";
    if (/clear (my |the )?cart|start over|empty (my |the )?cart/.test(text)) {
      u.state = fresh();
      await commit(db, u);
      return "Cart cleared. What would you like instead?";
    }
    if (/\bcancel (my |the |last )?order\b/.test(text)) {
      await call("cancel_order");
      return "Your latest order was cancelled.";
    }
    if (/\b(track|status|where is my|where’s my)\b/.test(text)) {
      const o = await call("track_order");
      return (
        "Your order from " +
        o.restaurant_name +
        " is " +
        o.status.toLowerCase().replaceAll("_", " ") +
        "."
      );
    }
    if (
      /^(preview( order)?|checkout|check out|place (my |the )?order|order now|review (my )?cart)[.! ]*$/.test(
        text,
      )
    )
      return u.state.lines.length ? preview() : question;
    if (/^(view |show |show me )?(my )?cart[?.! ]*$/.test(text)) {
      const c = await call("view_cart");
      return c.items.length
        ? c.items.map((i) => i.quantity + " × " + i.name).join(", ") +
            " · " +
            money(c.total) +
            "."
        : "Your cart is empty.";
    }
    if (
      /^(?:my usual|the usual|usual|order again|reorder|repeat (?:my )?last order)[.! ]*$/.test(
        text,
      )
    ) {
      const last = (await history(db, u)).find((o) => o.status !== "CANCELLED");
      if (!last) return "I don’t have a past order to repeat. " + question;
      if (u.state.lines.length)
        return "Your cart already has items. Clear it before repeating your last order?";
      // Preflight the full order against today’s profile, price and availability.
      view(
        u,
        last.items.map(({ dish_id, quantity }) => ({ dish_id, quantity })),
      );
      for (const { dish_id, quantity } of last.items)
        await call("add_to_cart", { dish_id, quantity });
      return preview();
    }
    if (
      /\b(vegan|keto|halal|kosher|sesame|mustard|celery|lupin|sulphites?|gluten intolerance)\b/.test(
        text,
      )
    )
      return "I can’t verify that dietary restriction from these menus, so I haven’t added anything.";
    const parsed = extract(text);
    if (/allerg/.test(text) && !parsed.exclude_allergens?.length)
      return "Which allergen should I exclude? I can check peanut, tree nuts, dairy, egg, gluten, soy, fish and shellfish.";
    const qty = quantity(text);
    const cart = await call("view_cart");
    const swap =
      /\b(swap|replace|instead|less spicy|milder|cheaper)\b/.test(text) &&
      !!cart.items.length;
    const item =
      cart.items.find((i) => text.includes(i.dish_id.toLowerCase())) ||
      cart.items.find((i) =>
        i.name
          .toLowerCase()
          .split(" ")
          .some((w) => w.length > 3 && text.includes(w)),
      ) ||
      (cart.items.length === 1 ? cart.items[0] : undefined);
    const remove = /^(remove|delete|minus)\b/.test(text);
    const edit =
      /^(make (it|that)|change (it )?to|set quantity|double it|one more|add another|add one more)/.test(
        text,
      );
    if ((edit || remove || swap) && !item)
      return cart.items.length
        ? "Which item in your cart should I change?"
        : "Which dish do you mean?";
    if (item && (edit || remove)) {
      if (!remove) u.state.constraints = combine(u.state.constraints, parsed);
      const n = remove
        ? 0
        : /double/.test(text)
          ? item.quantity * 2
          : /more|another/.test(text)
            ? item.quantity + 1
            : qty;
      if (n === undefined) return "How many would you like?";
      return change({ dish_id: item.dish_id, mode: "set", quantity: n });
    }
    const selection = text.match(
      /^(?:add |pick |choose |the )?(first|second|third|[123])(?: one)?[.! ]*$/,
    );
    const idx = selection
      ? (["first", "second", "third"].indexOf(selection[1]) + 1 ||
          Number(selection[1])) - 1
      : -1;
    const id =
      text.match(/\bd\d{4}\b/)?.[0].toUpperCase() ?? u.state.choices?.[idx];
    if (id && dishById.has(id)) {
      u.state.constraints = combine(
        u.state.constraints,
        combine(u.state.pending, parsed),
      );
      return change({
        dish_id: id,
        quantity: selection ? (u.state.servings ?? 1) : (qty ?? 1),
      });
    }
    const offer = async (reason: string) => {
      const rules = combine(
        u.state.constraints,
        combine(u.state.pending, parsed),
      );
      u.state.pending = {
        max_price: rules.max_price,
        max_eta_minutes: rules.max_eta_minutes,
        diet: rules.diet,
        exclude_allergens: rules.exclude_allergens,
      };
      u.state.alternative = true;
      delete u.state.choices;
      await commit(db, u);
      return reason;
    };
    if (
      /from [\w ]+ \d+\b/.test(text) &&
      !parsed.restaurant_id &&
      !/under|within| in /.test(text)
    )
      return offer(
        "I couldn’t find that restaurant in " +
          p.city +
          ". Would you like a recommendation from an open restaurant?",
      );
    if (
      !Object.keys(parsed).length &&
      !swap &&
      !/surprise|recommend|lunch|dinner|breakfast|snack|meal|hungry|anything|kuch|usual|suggest/.test(
        text,
      )
    )
      return question;
    if (qty !== undefined && (qty < 1 || qty > 50))
      return "How many servings would you like, between 1 and 50?";

    const rules = combine(
      u.state.constraints,
      combine(u.state.pending, parsed),
    );
    const amount = qty ?? (swap ? item!.quantity : 1);
    const limit = Math.min(p.budget, rules.max_price ?? Infinity);
    const available = limit - cart.total + (swap ? item!.subtotal : 0);
    const f: Filters = {
      ...rules,
      max_price: Math.max(0, Math.floor(available / amount)),
    };
    if (cart.restaurant_id && !(swap && cart.items.length === 1)) {
      if (parsed.restaurant_id && parsed.restaurant_id !== cart.restaurant_id)
        return (
          "Your cart is from " +
          cart.restaurant_name +
          ". Say “clear cart” to start a new restaurant order."
        );
      f.restaurant_id = cart.restaurant_id;
    }
    if (swap && /less spicy|milder/.test(text)) {
      if (item!.spice_level === 1)
        return "That dish is already at the mildest spice level. Would you like a different dish?";
      f.max_spice = item!.spice_level - 1;
      delete f.min_spice;
      if (!/ for | with /.test(text)) delete f.query;
    }
    if (swap && text.includes("cheaper"))
      f.max_price = Math.min(f.max_price!, item!.price - 1);
    if (
      parsed.query &&
      /prawn|crab|egg|fish|chicken|mutton|paneer|peanut/.test(parsed.query)
    ) {
      const conflict = [...dishById.values()].filter((d) =>
        d.name.toLowerCase().includes(parsed.query!),
      );
      if (conflict.length && conflict.every((d) => !fits(d, p, f)))
        return offer(
          "I can’t add " +
            parsed.query +
            " because of your diet or allergen settings. Would you like a compatible alternative?",
        );
    }
    const res = await call("search_restaurants", f);
    if (f.restaurant_id && res.restaurants.length) {
      const { city, open_only, limit, restaurant_id, ...filters } = f;
      const menu = await call("get_menu", {
        ...filters,
        restaurant_id: f.restaurant_id,
      });
      res.restaurants[0].dishes = menu.dishes;
    }
    const hour =
      (new Date().getUTCHours() +
        5 +
        Number(new Date().getUTCMinutes() >= 30)) %
      24;
    const mealtime =
      hour < 11
        ? /idli|dosa|upma|paratha/i
        : hour >= 16 && hour < 19
          ? /chaat|puri|vada|roll/i
          : /thali|rice|biryani|paneer|dal/i;
    const affinity = (name: string) =>
      /surprise|recommend|hungry|kuch/.test(text) && mealtime.test(name)
        ? 1
        : 0;
    const options = res.restaurants
      .flatMap((r) => r.dishes.map((d) => ({ ...d, restaurant: r.name })))
      .filter((d) => !swap || d.id !== item!.dish_id)
      .sort(
        (a, b) =>
          affinity(b.name) - affinity(a.name) ||
          (/cheap|budget|affordable/.test(text)
            ? a.price - b.price
            : /quick|fast|jaldi/.test(message)
              ? a.eta_minutes - b.eta_minutes
              : /light/.test(text)
                ? a.spice_level - b.spice_level || a.price - b.price
                : b.rating - a.rating || a.eta_minutes - b.eta_minutes),
      );
    if (!options.length) {
      const description = parsed.query || parsed.cuisine || "dish";
      const warning =
        amount * Math.max(...Array.from(dishById.values(), (d) => d.price)) >
        2000
          ? " Orders above ₹2,000 need a second confirmation."
          : "";
      if (alternative)
        return (
          "No options match your current filters in " +
          p.city +
          ". Would you like to adjust your budget or delivery time?"
        );
      return offer(
        "No matching " +
          description +
          " for " +
          amount +
          " within " +
          money(limit) +
          " in " +
          p.city +
          " with these restrictions." +
          warning +
          " Would you like another option?",
      );
    }
    if (
      /^(show|list|find|suggest|what|which|browse)|\b(options|menu|choices)\b/.test(
        text,
      )
    ) {
      const choices = options.slice(0, 3);
      u.state.choices = choices.map((o) => o.id);
      u.state.pending = rules;
      u.state.servings = amount;
      await commit(db, u);
      return (
        choices
          .map(
            (o, i) =>
              i +
              1 +
              ". " +
              o.name +
              " · " +
              money(o.price * amount) +
              " · " +
              o.eta_minutes +
              " min",
          )
          .join("\n") + "\nWhich one would you like?"
      );
    }
    const pick = options[0];

    u.state.constraints = {
      diet: rules.diet,
      max_price: rules.max_price,
      max_eta_minutes: rules.max_eta_minutes,
      exclude_allergens: rules.exclude_allergens,
    };
    return change({
      dish_id: pick.id,
      quantity: amount,
      ...(swap ? { mode: "swap", replace_dish_id: item!.dish_id } : {}),
    });
  });
}
