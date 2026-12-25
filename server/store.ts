import { z } from "zod/v4";
import { check, profileSchema, type Profile, type Filters } from "./catalog";

export interface Statement {
  bind(...params: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
}
export type Line = { dish_id: string; quantity: number };
type Confirmation = {
  id: string;
  expires: number;
  second: boolean;
  chat: boolean;
  snapshot: string;
};
export type State = {
  lines: Line[];
  preview?: Confirmation;
  constraints?: Filters;
  choices?: string[];
  focus?: string;
  pending?: Filters;
  alternative?: boolean;
  servings?: number;
};
export type User = {
  id: string;
  email: string | null;
  profile: Profile;
  state: State;
  revision: number;
};
export const fresh = (): State => ({ lines: [] });
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
export const digest = async (value: string) =>
  hex(await crypto.subtle.digest("SHA-256", enc.encode(value)));
async function derive(pass: string, salt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(pass),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: enc.encode(salt),
        iterations: 100000,
      },
      key,
      256,
    ),
  );
}
function equal(a: string, b: string) {
  let delta = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) delta |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return delta === 0;
}
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(240),
  password: z.string().min(10).max(128),
});
export async function issue(db: Database, route: string, body: unknown) {
  const evalUser = route === "eval/token";
  const credentials = evalUser ? null : loginSchema.parse(body);
  let uid = crypto.randomUUID() as string;
  const writes: Statement[] = [];
  if (route === "login" && credentials) {
    const found = await db
      .prepare("SELECT id,password FROM users WHERE email=?")
      .bind(credentials.email)
      .first<{ id: string; password: string }>();
    const [salt, hash] = (found?.password || crypto.randomUUID() + ":-").split(
      ":",
    );
    const candidate = await derive(credentials.password, salt);
    check(
      equal(candidate, hash) && found,
      "INVALID_LOGIN",
      "Incorrect email or password.",
      401,
    );
    uid = found.id;
  } else {
    const profile = profileSchema.parse(
      evalUser ? body : (body as { profile: unknown }).profile,
    );
    const salt = crypto.randomUUID();
    const password = credentials
      ? salt + ":" + (await derive(credentials.password, salt))
      : null;
    writes.push(
      db
        .prepare(
          "INSERT INTO users(id,email,password,profile,state) VALUES(?,?,?,?,?)",
        )
        .bind(
          uid,
          credentials?.email ?? null,
          password,
          JSON.stringify(profile),
          JSON.stringify(fresh()),
        ),
    );
  }
  const token = crypto.randomUUID() + crypto.randomUUID();
  writes.push(
    db
      .prepare("INSERT INTO sessions(digest,uid,expires) VALUES(?,?,?)")
      .bind(
        await digest(token),
        uid,
        Date.now() + (evalUser ? 86400000 : 604800000),
      ),
  );
  try {
    await db.batch(writes);
  } catch (e) {
    check(
      !String(e).includes("UNIQUE"),
      "DUPLICATE",
      "Email already registered. Try signing in.",
      409,
    );
    throw e;
  }
  return { token };
}
export async function identify(db: Database, request: Request) {
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer (\S+)$/i)?.[1];
  check(
    token && token.length <= 256,
    "AUTH",
    "A bearer token is required.",
    401,
  );
  const key = await digest(token);
  const row = await db
    .prepare(
      "SELECT u.id,email,profile,state,revision FROM users u JOIN sessions s ON u.id=s.uid WHERE s.digest=? AND s.expires>?",
    )
    .bind(key, Date.now())
    .first<{
      id: string;
      email: string | null;
      profile: string;
      state: string;
      revision: number;
    }>();
  check(row, "AUTH", "Session expired or invalid. Please sign in.", 401);
  const user: User = {
    ...row,
    profile: JSON.parse(row.profile),
    state: JSON.parse(row.state),
  };
  return { user, key };
}
// Each preceding write also tests the same revision. D1 batch executes in a single
// transaction. A concurrent loser has zero changes across the entire batch.
export async function commit(
  db: Database,
  u: User,
  preceding: Statement[] = [],
) {
  const cas = db
    .prepare(
      "UPDATE users SET profile=?,state=?,revision=revision+1 WHERE id=? AND revision=?",
    )
    .bind(JSON.stringify(u.profile), JSON.stringify(u.state), u.id, u.revision);
  const result = await db.batch([...preceding, cas]);
  check(
    result.every((r) => r.meta.changes === 1),
    "CONFLICT",
    "Your cart changed elsewhere. Review it and try again.",
    409,
  );
  u.revision++;
}
