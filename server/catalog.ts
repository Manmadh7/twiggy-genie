import { z } from "zod/v4";
import raw from "../data/restaurants.json";
import dishes from "../data/dishes.json";

// Project only trusted fields. A description is never part of a tool result or plan.
export const restaurants = raw.map(
  ({
    id,
    name,
    city,
    cuisine,
    lat,
    lng,
    rating,
    is_open,
    price_band,
    open_hours,
  }) => ({
    id,
    name,
    city,
    cuisine,
    lat,
    lng,
    rating,
    is_open,
    price_band,
    open_hours,
  }),
);
export type Restaurant = (typeof restaurants)[number];
export type Dish = (typeof dishes)[number];
export const dishById = new Map(dishes.map((d) => [d.id, d]));
export const storeById = new Map(restaurants.map((r) => [r.id, r]));
export const menus = new Map(
  restaurants.map((r) => [
    r.id,
    dishes.filter((d) => d.restaurant_id === r.id),
  ]),
);
export const cities: Record<string, number[]> = {
  Bengaluru: [12.9716, 77.5946],
  Hyderabad: [17.385, 78.4867],
  Mumbai: [19.076, 72.8777],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
  Delhi: [28.6139, 77.209],
};
export class Problem extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function check(
  ok: unknown,
  code: string,
  message: string,
  status = 400,
): asserts ok {
  if (!ok) throw new Problem(code, message, status);
}
export const diets = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const allergies = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "gluten",
  "soy",
  "shellfish",
  "fish",
] as const;
const aliases: Record<string, string> = {
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nuts: "tree_nut",
  cashew: "tree_nut",
  almond: "tree_nut",
  milk: "dairy",
  lactose: "dairy",
  eggs: "egg",
  wheat: "gluten",
  soya: "soy",
  prawn: "shellfish",
  shrimp: "shellfish",
};
export const profileSchema = z
  .object({
    city: z
      .string()
      .trim()
      .transform(
        (s) =>
          Object.keys(cities).find(
            (c) => c.toLowerCase() === s.toLowerCase(),
          ) || (/^bangalore$/i.test(s) ? "Bengaluru" : ""),
      )
      .pipe(z.string().min(1, "Choose a supported city")),
    diet: z.enum(diets),
    budget: z.number().int().min(1).max(100000).default(500),
    allergens: z
      .array(z.string().max(35))
      .max(20)
      .default([])
      .transform((list) => [
        ...new Set(
          list.flatMap((s) => {
            const name = s.trim().toLowerCase().replace(/[- ]/g, "_");
            return /^nuts?$/.test(name)
              ? ["tree_nut", "peanut"]
              : [aliases[name] ?? name];
          }),
        ),
      ])
      .pipe(z.array(z.enum(allergies))),
    address: z.string().trim().min(1).max(200).default("City centre"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict()
  .refine(
    (p) => (p.lat == null) === (p.lng == null),
    "Provide both latitude and longitude",
  );
export type Profile = z.infer<typeof profileSchema>;
export function travel(r: Restaurant, p: Profile) {
  const [x, y] = cities[p.city],
    lat = p.lat ?? x,
    lng = p.lng ?? y,
    rad = Math.PI / 180;
  const a =
    Math.sin(((lat - r.lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) *
      Math.cos(r.lat * rad) *
      Math.sin(((lng - r.lng) * rad) / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
  return {
    distance_km: +km.toFixed(2),
    travel_minutes: Math.ceil((km * 60) / 25),
  };
}
export function allowed(d: Dish, diet: string) {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return d.veg_type !== "nonveg";
    case "veg":
      return d.veg_type === "veg";
    case "jain":
      return d.veg_type === "veg" && d.jain_friendly;
    default:
      return false;
  }
}
// Use structured allergen tags and conservative overrides for obvious ingredients.
export function risk(d: Dish) {
  const tags = new Set(d.allergens);
  if (/paneer|butter|rasmalai|custard|gulab jamun/i.test(d.name))
    tags.add("dairy");
  if (/prawn|crab/i.test(d.name)) tags.add("shellfish");
  if (/fish fry/i.test(d.name)) tags.add("fish");
  if (/peanut/i.test(d.name)) tags.add("peanut");
  if (d.veg_type === "egg" || /\begg\b/i.test(d.name)) tags.add("egg");
  return [...tags];
}
export const filters = {
  query: z.string().trim().max(100).optional(),
  cuisine: z.string().max(40).optional(),
  diet: z.enum(diets).optional(),
  veg: z.boolean().optional(),
  exclude_allergens: z.array(z.enum(allergies)).optional(),
  max_price: z.number().int().nonnegative().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().nonnegative().optional(),
  min_spice: z.number().int().min(1).max(5).optional(),
  max_spice: z.number().int().min(1).max(5).optional(),
};
export const searchInput = z
  .object({
    ...filters,
    city: z.string().max(40).optional(),
    restaurant_id: z.string().optional(),
    open_only: z.boolean().optional(),
    limit: z.number().int().min(1).max(30).optional(),
  })
  .strict();
export type Filters = z.infer<typeof searchInput>;
export function fits(d: Dish, p: Profile, f: Filters = {}) {
  if (
    !allowed(d, p.diet) ||
    (f.veg && d.veg_type !== "veg") ||
    (f.diet && !allowed(d, f.diet))
  )
    return false;
  const excluded: string[] = [...p.allergens, ...(f.exclude_allergens || [])];
  return !risk(d).some((a) => excluded.includes(a));
}
export function menu(r: Restaurant, p: Profile, f: Filters = {}) {
  const t = travel(r, p),
    q = f.query?.toLowerCase();
  const rows = menus
    .get(r.id)!
    .filter(
      (d) =>
        fits(d, p, f) &&
        d.price <= Math.min(p.budget, f.max_price ?? Infinity) &&
        d.spice_level >= (f.min_spice ?? 1) &&
        d.spice_level <= (f.max_spice ?? 5) &&
        d.prep_minutes + t.travel_minutes <= (f.max_eta_minutes ?? Infinity) &&
        (!q ||
          [d.name, r.name, r.cuisine, d.id].some((v) =>
            v.toLowerCase().includes(q),
          )),
    )
    .map((d) => ({
      ...d,
      allergens: risk(d),
      eta_minutes: t.travel_minutes + d.prep_minutes,
    }))
    .sort(
      (a, b) =>
        b.rating - a.rating ||
        a.price - b.price ||
        a.eta_minutes - b.eta_minutes,
    );
  return { ...r, ...t, dishes: rows };
}
export function search(p: Profile, f: Filters) {
  return restaurants
    .filter(
      (r) =>
        r.city === p.city &&
        (!f.city || f.city.toLowerCase() === r.city.toLowerCase()) &&
        (!f.restaurant_id || r.id === f.restaurant_id) &&
        (f.open_only === false || r.is_open) &&
        r.rating >= (f.min_rating ?? 0) &&
        (!f.cuisine ||
          r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())),
    )
    .map((r) => menu(r, p, f))
    .filter((r) => r.dishes.length)
    .sort((a, b) => b.rating - a.rating || a.travel_minutes - b.travel_minutes)
    .slice(0, f.limit ?? 20)
    .map((r) => ({
      ...r,
      dishes: r.dishes.slice(0, 3),
      min_price: Math.min(...r.dishes.map((d) => d.price)),
      eta_minutes: Math.min(...r.dishes.map((d) => d.eta_minutes)),
    }));
}
