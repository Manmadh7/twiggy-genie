"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  MapPin,
  ChevronDown,
  ReceiptText,
  UserRound,
  ShoppingBag,
  Mic,
  Send,
  Volume2,
  VolumeX,
  Plus,
  Minus,
  SlidersHorizontal,
  Clock3,
  IndianRupee,
  Sparkles,
  Leaf,
  ShieldCheck,
  Check,
  X,
  Trash2,
  LoaderCircle,
  RotateCcw,
  TriangleAlert,
  AudioLines,
  Code2,
} from "lucide-react";
import type { Result } from "../server/commerce";
import type { Profile } from "../server/catalog";

type Cart = Result<"view_cart">;
type Order = Result<"track_order">;
type Info = {
  profile: Profile;
  cart: Cart;
  orders: Order[];
  email: string | null;
  confirm: boolean;
  second: boolean;
};
type Modal =
  | "profile"
  | "orders"
  | "login"
  | "signup"
  | "cart"
  | "credits"
  | "mcp"
  | null;
type Trace = { name: string; phase: string; ms?: number; args?: unknown };
type Turn = { user?: string; reply: string; tools: Trace[]; error?: boolean };
const defaults: Profile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: [],
  address: "City centre",
  budget: 500,
};
const diets = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-veg",
};
const phases: Record<string, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Accepted by the restaurant",
  PREPARING: "Preparing your food",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const format = (n: number) => "₹" + n.toLocaleString("en-IN");
const actionable = (o: Order) => !["CANCELLED", "DELIVERED"].includes(o.status);
const mount = () =>
  window.location.hostname.endsWith(".chatgpt.site") ||
  /^\/genie(\/|$)/.test(window.location.pathname)
    ? "/genie"
    : "";
const keyName = "twiggy.session.v1";
const ideas = [
  {
    name: "Spicy paneer",
    photo: "paneer",
    ask: "Get me something spicy with paneer",
  },
  { name: "Crispy dosa", photo: "dosa", ask: "Order a masala dosa" },
  {
    name: "Something sweet",
    photo: "jamun",
    ask: "Find me a dessert under ₹200",
  },
];
async function request(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
  token = localStorage.getItem(keyName),
) {
  const response = await fetch(mount() + "/api/" + path, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
  });
  if (!response.ok) {
    const data: any = await response.json().catch(() => ({}));
    throw Object.assign(
      new Error(data.error || "Unable to reach Twiggy. Please retry."),
      { status: response.status },
    );
  }
  return response.json() as Promise<any>;
}
async function stream(
  path: string,
  receive: (key: string, data: any) => void,
  body?: unknown,
  signal?: AbortSignal,
) {
  const response = await fetch(mount() + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      authorization: "Bearer " + localStorage.getItem(keyName),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!response.ok || !response.body)
    throw Error("Connection lost. Refresh to reconnect.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() || "";
    for (const block of blocks) {
      const [event, line] = block.split("\n");
      if (event && line) receive(event.slice(7), JSON.parse(line.slice(6)));
    }
  }
}
export default function Home() {
  const [info, setInfo] = useState<Info>(),
    [modal, setModal] = useState<Modal>(null);
  const [form, setForm] = useState(defaults),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [text, setText] = useState(""),
    [turns, setTurns] = useState<Turn[]>([]);
  const [listening, setListening] = useState(false),
    [audio, setAudio] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    log = useRef<HTMLDivElement>(null),
    init = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const p = info?.profile || defaults,
    cart = info?.cart,
    orders = info?.orders || [];
  const total = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const live = orders.find(actionable);
  const refresh = async () => {
    const next: Info = await request("state");
    setInfo(next);
    return next;
  };
  function show(m: Modal) {
    setForm(p);
    setError("");
    setModal(m);
  }
  async function guest() {
    const { token } = await request("eval/token", defaults, "POST", null);
    localStorage.setItem(keyName, token);
    await refresh();
  }
  useEffect(() => {
    if (init.current) return;
    init.current = true;
    async function load() {
      if (!localStorage.getItem(keyName)) return guest();
      try {
        await refresh();
      } catch (e: any) {
        if (e.status === 401) await guest();
        else throw e;
      }
    }
    load().catch((e) => setError(e.message));
    const update = () => {
      if (localStorage.getItem(keyName)) refresh().catch(() => {});
    };
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, []);
  useEffect(() => {
    if (modal) {
      dialog.current?.showModal();
    } else dialog.current?.close();
  }, [modal]);
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, busy]);
  useEffect(() => {
    if (!live) return;
    const ctrl = new AbortController();
    let previous = live.status;
    const listen = () =>
      stream(
        "events?order_id=" + live.order_id,
        (key, o: Order) => {
          if (key !== "order" || o.status === previous) return;
          previous = o.status;
          setInfo((old) =>
            old
              ? {
                  ...old,
                  orders: old.orders.map((row) =>
                    row.order_id === o.order_id ? o : row,
                  ),
                }
              : old,
          );
          setTurns((old) => [
            ...old,
            { reply: phases[o.status] + " · " + o.restaurant_name, tools: [] },
          ]);
        },
        undefined,
        ctrl.signal,
      ).catch(() => {
        if (!ctrl.signal.aborted)
          setTimeout(() => {
            if (!ctrl.signal.aborted) listen();
          }, 3000);
      });
    listen();
    return () => ctrl.abort();
  }, [live?.order_id]);

  async function send(raw: string) {
    const msg = raw.trim();
    if (!msg || busy || !info) return;
    setBusy(true);
    setText("");
    show(null);
    const turn: Turn = { user: msg, tools: [], reply: "" };
    let index = 0;
    setTurns((old) => {
      index = old.length;
      return [...old, turn];
    });
    try {
      await stream(
        "chat",
        (key, data) => {
          if (key === "tool") {
            if (data.phase === "start") turn.tools.push(data);
            else Object.assign(turn.tools[turn.tools.length - 1], data);
          }
          if (key === "delta") turn.reply += data;
          if (key === "error") {
            turn.reply = data.message;
            turn.error = true;
          }
          if (key === "done")
            setInfo((old) => (old ? { ...old, ...data } : old));
          setTurns((old) => old.map((x, i) => (i === index ? { ...turn } : x)));
        },
        { message: msg },
      );
      await refresh();
      if (audio && window.speechSynthesis && turn.reply) {
        const speech = new SpeechSynthesisUtterance(turn.reply);
        speech.lang = "en-IN";
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(speech);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function dictate() {
    const w = window as any,
      Recognition = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Recognition) {
      setError(
        "Speech input needs a browser with speech recognition. You can still type your order.",
      );
      return;
    }
    const rec = new Recognition();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () =>
      setError(
        "I couldn’t hear that. Check your microphone access or type below.",
      );
    rec.onresult = (e: any) => {
      setText(e.results[0][0].transcript);
      input.current?.focus();
    };
    rec.start();
  }
  async function update(path: string, data?: unknown, method?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await request(path, data, method);
      if (path === "logout") {
        localStorage.removeItem(keyName);
        await guest();
      } else {
        if (result.token) localStorage.setItem(keyName, result.token);
        await refresh();
      }
      if (["profile", "signup", "login", "logout", "chat/reset"].includes(path))
        setTurns([]);
      if (path.endsWith("/cancel"))
        setTurns((old) => [...old, { reply: "Order cancelled.", tools: [] }]);
      if (path !== "cart") show(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const preferences = (
    <section className="prefs">
      <div className="row spread">
        <h3>Food preferences</h3>
        <button className="edit" onClick={() => show("profile")}>
          <SlidersHorizontal size={15} /> Edit
        </button>
      </div>
      <div className="pills">
        <span>
          <Leaf size={15} color="#378054" />
          {diets[p.diet]}
        </span>
        <span>
          <IndianRupee size={15} />
          {p.budget} budget
        </span>
        {p.allergens.map((a) => (
          <span key={a}>
            <ShieldCheck size={15} />
            No {a.replace("_", " ")}
          </span>
        ))}
      </div>
    </section>
  );
  const basket = (
    <>
      <div className="carttitle row">
        <ShoppingBag size={23} />
        <h2>Your cart</h2>
        <span className="count">{total}</span>
        {!!total && (
          <button
            className="icon clear"
            title="Clear cart"
            disabled={busy}
            onClick={() => send("Clear cart")}
          >
            <Trash2 size={17} />
          </button>
        )}
      </div>
      {total && cart ? (
        <div className="filled">
          <h3>{cart.restaurant_name}</h3>
          <p className="muted row">
            <Clock3 size={15} />
            {cart.eta_minutes} min · {p.address}
          </p>
          {cart.items.map((i) => (
            <div className="line" key={i.id}>
              <div className="row spread">
                <strong>{i.name}</strong>
                <b>{format(i.subtotal)}</b>
              </div>
              <div className="row spread subrow">
                <span>
                  {i.veg_type} · Spice {i.spice_level}/5
                </span>
                <div className="stepper">
                  {[-1, 1].map((v) => (
                    <React.Fragment key={v}>
                      {v === 1 && <span>{i.quantity}</span>}
                      <button
                        aria-label={
                          (v === 1 ? "Increase " : "Decrease ") + i.name
                        }
                        disabled={busy}
                        onClick={() =>
                          update("cart", {
                            dish_id: i.id,
                            mode: "set",
                            quantity: i.quantity + v,
                          })
                        }
                      >
                        {v === 1 ? <Plus size={15} /> : <Minus size={15} />}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              </div>
              {!!i.allergens.length && (
                <small>
                  Contains {i.allergens.join(", ").replaceAll("_", " ")}
                </small>
              )}
            </div>
          ))}
          <div className="row spread total">
            <b>Total</b>
            <b>{format(cart.total)}</b>
          </div>
          {info?.confirm && (
            <p className="muted">
              {info.second
                ? "Over ₹2,000. Confirm a second time."
                : "Deliver to " + p.address + ", " + p.city + "?"}
            </p>
          )}
          <button
            className="primary"
            disabled={busy}
            onClick={() => send(info?.confirm ? "Yes" : "Preview order")}
          >
            {info?.confirm
              ? info.second
                ? "Yes, confirm again"
                : "Yes, place order"
              : "Review order"}
          </button>
          {info?.confirm && (
            <button
              className="quiet"
              disabled={busy}
              onClick={() => send("No")}
            >
              Keep editing
            </button>
          )}
        </div>
      ) : live ? (
        <section className="empty">
          <img src="/bag.svg" alt="" />
          <h3>{phases[live.status]}</h3>
          <p>
            {live.restaurant_name} · {format(live.total)}
          </p>
          <button className="edit" onClick={() => show("orders")}>
            Track order
          </button>
        </section>
      ) : (
        <section className="empty">
          <img src="/bag.svg" alt="" />
          <h3>Your cart is empty</h3>
          <p>
            Tell Genie what you’re craving
            <br />
            to get started.
          </p>
        </section>
      )}
      {preferences}
    </>
  );
  const notice = error && (
    <div role="alert">
      <TriangleAlert size={18} />
      <span>{error}</span>
      <button aria-label="Dismiss" onClick={() => setError("")}>
        <X size={17} />
      </button>
    </div>
  );
  const composer = (
    <div className="composerBox">
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <input
          ref={input}
          aria-label="Message Genie"
          value={text}
          maxLength={800}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            listening
              ? "Listening…"
              : turns.length
                ? "Message Genie…"
                : "Try “Something spicy under ₹300”"
          }
        />
        <button
          type="button"
          className="icon"
          title="Dictate a message"
          aria-label="Use microphone"
          onClick={dictate}
        >
          {listening ? <AudioLines color="#f45a1c" /> : <Mic size={21} />}
        </button>
        <button
          className="submit"
          aria-label="Send message"
          disabled={busy || !info}
        >
          {busy ? <LoaderCircle className="spin" /> : <Send size={21} />}
        </button>
      </form>
      <div className="fine">
        <ShieldCheck size={15} />
        Genie always asks before placing an order.
      </div>
    </div>
  );
  return (
    <div className="app">
      <header>
        <nav>
          <button
            className="brand"
            aria-label="Twiggy Genie home"
            onClick={() => {
              if (!busy && info) update("chat/reset", {});
            }}
          >
            <img src="/genie.svg" alt="" />
            <span>
              Twiggy <em>Genie</em>
            </span>
          </button>
          <button className="location" onClick={() => show("profile")}>
            <MapPin size={18} color="var(--accent)" />
            {p.city}
            <ChevronDown size={15} />
          </button>
          <div className="grow" />
          <button
            className="navitem"
            title="Order history"
            onClick={() => show("orders")}
          >
            <ReceiptText size={19} />
            <span>Orders</span>
            {live && <i />}
          </button>
          <button
            className="mobilecart"
            aria-label="Your cart"
            onClick={() => show("cart")}
          >
            <ShoppingBag size={20} />
            {total || ""}
          </button>
          <button
            aria-label={info?.email ? "Account" : "Sign in"}
            className="signin"
            onClick={() => show(info?.email ? "profile" : "login")}
          >
            <UserRound size={17} />
            <span>{info?.email ? "Account" : "Sign in"}</span>
          </button>
        </nav>
      </header>
      <main>
        <section className="chat">
          <div className="toolbar">
            <span className="online">
              <i />
              {info ? "Genie is online" : "Connecting…"}
            </span>
            <div className="grow" />
            {!!turns.length && (
              <button
                disabled={busy}
                title="New conversation"
                onClick={() => update("chat/reset", {})}
              >
                <RotateCcw size={16} />
                New chat
              </button>
            )}
            <button
              title={audio ? "Mute replies" : "Read replies aloud"}
              aria-label="Read replies aloud"
              aria-pressed={audio}
              onClick={() => {
                window.speechSynthesis?.cancel();
                setAudio(!audio);
              }}
            >
              {audio ? (
                <Volume2 size={19} color="var(--accent)" />
              ) : (
                <VolumeX size={19} />
              )}
            </button>
          </div>
          {!modal && notice}
          {!turns.length ? (
            <div className="welcome">
              <img className="hero" src="/genie.svg" alt="" />
              <h1>
                What are you <em>craving?</em>
              </h1>
              <p>
                Tell me your mood, budget or diet. I’ll find your next meal.
              </p>
              <div className="cards">
                {ideas.map((x) => (
                  <button
                    className="food"
                    key={x.photo}
                    onClick={() => send(x.ask)}
                    disabled={busy || !info}
                  >
                    <img src={"/" + x.photo + ".jpg"} alt="" />
                    <span>{x.name}</span>
                  </button>
                ))}
              </div>
              <div className="shortcuts">
                <button onClick={() => send("Find a meal under ₹300")}>
                  <IndianRupee size={16} />
                  Under ₹300
                </button>
                <button onClick={() => send("Show meals in 30 minutes")}>
                  <Clock3 size={16} />
                  In 30 min
                </button>
                <button onClick={() => send("Surprise me")}>
                  <Sparkles size={16} />
                  Surprise me
                </button>
              </div>
            </div>
          ) : (
            <div className="messages" ref={log} aria-live="polite">
              {turns.map((turn, i) => (
                <div key={i} className="turn">
                  {turn.user && <div className="sent">{turn.user}</div>}
                  <div className="response">
                    <img src="/genie.svg" alt="Genie" />
                    <div>
                      {!!turn.tools.length && (
                        <details>
                          <summary>
                            <Code2 size={15} />
                            {turn.tools.length} tool{" "}
                            {turn.tools.length === 1 ? "call" : "calls"}
                          </summary>
                          {turn.tools.map((t, j) => (
                            <div className="trace" key={j}>
                              {t.phase === "done" ? (
                                <Check size={14} />
                              ) : t.phase === "failed" ? (
                                <X size={14} />
                              ) : (
                                <LoaderCircle size={14} className="spin" />
                              )}
                              <code>{t.name}</code>
                              <span>{t.ms != null ? t.ms + " ms" : ""}</span>
                              {t.args && Object.keys(t.args).length > 0 ? (
                                <pre>{JSON.stringify(t.args)}</pre>
                              ) : null}
                            </div>
                          ))}
                        </details>
                      )}
                      <p className={turn.error ? "warn" : ""}>
                        {turn.reply || "Checking…"}
                      </p>
                      {i === turns.length - 1 && !busy && info?.confirm && (
                        <div className="actions">
                          <button onClick={() => send("Yes")}>
                            {info.second
                              ? "Yes, confirm again"
                              : "Yes, place order"}
                          </button>
                          <button onClick={() => send("No")}>
                            No, keep editing
                          </button>
                        </div>
                      )}
                      {i === turns.length - 1 &&
                        turn.reply.includes("Which one would you like?") && (
                          <div className="actions">
                            {["First", "Second", "Third"]
                              .slice(0, turn.reply.split("\n").length - 1)
                              .map((c) => (
                                <button key={c} onClick={() => send(c)}>
                                  {c}
                                </button>
                              ))}
                          </div>
                        )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {composer}
        </section>
        <aside>{basket}</aside>
      </main>
      <footer>
        <span>Simulated orders · No real payments</span>
        <div className="grow" />
        <button onClick={() => show("mcp")}>Connect MCP</button>
        <button onClick={() => show("credits")}>Photo credits</button>
      </footer>

      <dialog
        ref={dialog}
        onCancel={() => setModal(null)}
        onClick={(e) => {
          if (e.target === dialog.current) show(null);
        }}
      >
        <div className="modal">
          <button
            className="close icon"
            aria-label="Close"
            onClick={() => show(null)}
          >
            <X size={20} />
          </button>
          {modal === "cart" && basket}
          {modal === "profile" && (
            <>
              <h2>Delivery & preferences</h2>
              <form
                className="stack"
                key="prefs"
                onSubmit={(e) => {
                  e.preventDefault();
                  update("profile", form, "PUT");
                }}
              >
                <label>
                  City
                  <select
                    value={form.city}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        city: e.target.value,
                        lat: undefined,
                        lng: undefined,
                      })
                    }
                  >
                    {cities.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Delivery address
                  <input
                    required
                    maxLength={200}
                    value={form.address}
                    onChange={(e) =>
                      setForm({ ...form, address: e.target.value })
                    }
                  />
                </label>
                <details>
                  <summary>Delivery coordinates (optional)</summary>
                  <p className="muted">
                    ETA uses the city centre unless both fields are set.
                  </p>
                  <div className="row">
                    {(["lat", "lng"] as const).map((k) => (
                      <label key={k}>
                        {k === "lat" ? "Latitude" : "Longitude"}
                        <input
                          type="number"
                          step="any"
                          value={form[k] ?? ""}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              [k]:
                                e.target.value === ""
                                  ? undefined
                                  : +e.target.value,
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </details>
                <div className="row">
                  <label>
                    Diet
                    <select
                      value={form.diet}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          diet: e.target.value as Profile["diet"],
                        })
                      }
                    >
                      {Object.entries(diets).map(([v, n]) => (
                        <option key={v} value={v}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Budget (₹)
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      required
                      value={form.budget || ""}
                      onChange={(e) =>
                        setForm({ ...form, budget: +e.target.value })
                      }
                    />
                  </label>
                </div>
                <fieldset>
                  <legend>Allergens to avoid</legend>
                  <div className="pills">
                    {(
                      [
                        "peanut",
                        "tree_nut",
                        "egg",
                        "soy",
                        "dairy",
                        "gluten",
                        "fish",
                        "shellfish",
                      ] as const
                    ).map((a) => {
                      const on = form.allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setForm({
                              ...form,
                              allergens: on
                                ? form.allergens.filter((x) => x !== a)
                                : [...form.allergens, a],
                            })
                          }
                        >
                          {on && <Check size={14} />}
                          {a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                {!!total && (
                  <small>Saving clears the cart and any active preview.</small>
                )}
                <button className="primary" disabled={busy}>
                  Save preferences
                </button>
              </form>
              {info?.email ? (
                <button className="quiet" onClick={() => update("logout", {})}>
                  Sign out of {info.email}
                </button>
              ) : (
                <button className="quiet" onClick={() => show("signup")}>
                  Create an account
                </button>
              )}
            </>
          )}
          {(modal === "login" || modal === "signup") && (
            <>
              <h2>
                {modal === "login" ? "Welcome back" : "Create an account"}
              </h2>
              <p className="muted">Save your preferences and order history.</p>
              <form
                className="stack"
                key={modal}
                onSubmit={(e) => {
                  e.preventDefault();
                  const fields = Object.fromEntries(
                    new FormData(e.currentTarget),
                  );
                  update(modal, {
                    ...fields,
                    ...(modal === "signup" ? { profile: p } : {}),
                  });
                }}
              >
                <label>
                  Email
                  <input
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                  />
                </label>
                <label>
                  Password
                  <input
                    name="password"
                    type="password"
                    minLength={10}
                    maxLength={128}
                    required
                    placeholder="At least 10 characters"
                    autoComplete={
                      modal === "signup" ? "new-password" : "current-password"
                    }
                  />
                </label>
                {!!total && (
                  <small>Guest cart items do not transfer to an account.</small>
                )}
                <button className="primary" disabled={busy}>
                  {modal === "login" ? "Sign in" : "Sign up"}
                </button>
              </form>
              <button
                className="quiet"
                onClick={() => show(modal === "login" ? "signup" : "login")}
              >
                {modal === "login"
                  ? "New here? Create an account"
                  : "Already registered? Sign in"}
              </button>
            </>
          )}
          {modal === "orders" && (
            <>
              <h2>Orders</h2>
              {!orders.length && (
                <p className="muted">Your first order will appear here.</p>
              )}
              {orders.map((o) => (
                <div className="order" key={o.order_id}>
                  <strong>
                    {o.restaurant_name} · {format(o.total)}
                  </strong>
                  <p>
                    {o.items.map((i) => i.quantity + " × " + i.name).join(", ")}
                  </p>
                  <b>{phases[o.status]}</b>
                  <small>
                    {new Date(o.created_at).toLocaleString("en-IN")}
                  </small>
                  {["PLACED", "ACCEPTED"].includes(o.status) && (
                    <button
                      className="quiet"
                      disabled={busy}
                      onClick={() =>
                        update("orders/" + o.order_id + "/cancel", {})
                      }
                    >
                      Cancel order
                    </button>
                  )}
                </div>
              ))}
              {orders.some((o) => o.status !== "CANCELLED") && (
                <button className="primary" onClick={() => send("My usual")}>
                  Repeat last order
                </button>
              )}
            </>
          )}
          {modal === "credits" && (
            <>
              <h2>Photo credits</h2>
              <p>
                From Wikimedia Commons, displayed with a cropped frame under{" "}
                <a href="https://creativecommons.org/licenses/by-sa/4.0/">
                  CC BY-SA 4.0
                </a>
                .
              </p>
              <p>
                <a href="https://commons.wikimedia.org/wiki/File:Paneer_Butter_Masala_-_Garnished.jpg">
                  Paneer
                </a>{" "}
                · Rohith Thulasidas
              </p>
              <p>
                <a href="https://commons.wikimedia.org/wiki/File:Masala_dosa1.jpg">
                  Dosa
                </a>{" "}
                · Raksha.1234
              </p>
              <p>
                <a href="https://commons.wikimedia.org/wiki/File:Gulab_Jamun,_New_Delhi.jpg">
                  Gulab jamun
                </a>{" "}
                · Bulbul10
              </p>
            </>
          )}
          {modal === "mcp" && (
            <>
              <h2>Connect an assistant</h2>
              <p>
                Use Streamable HTTP with a separate test user. Send a JSON POST
                to{" "}
                <code>
                  {window.location.origin}
                  {mount()}/api/eval/token
                </code>
                .
              </p>
              <pre>
                {JSON.stringify(
                  {
                    city: p.city,
                    diet: p.diet,
                    budget: p.budget,
                    allergens: p.allergens,
                  },
                  null,
                  2,
                )}
              </pre>
              <p>
                Set the Authorization header to{" "}
                <code>Bearer &lt;token&gt;</code> and connect to
              </p>
              <code>
                {window.location.origin}
                {mount()}/mcp
              </code>
            </>
          )}
          {modal && notice}
        </div>
      </dialog>
    </div>
  );
}
