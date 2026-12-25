# Twiggy Genie

[Open the working demo](https://twiggy-genie-gilt-ten.vercel.app) · [Architecture](ARCHITECTURE.md) · [Raw results](eval-results.json)

A food ordering assistant for six Indian cities. The chat client and external MCP clients share eight typed tools, a server-validated cart and a simulated checkout. The original catalogue contains 120 restaurants and 3,000 dishes. Use fictional information. No money moves and no food is dispatched.

## Quick demo

1. Open the app as a guest in Bengaluru. The default vegetarian profile has a ₹500 budget. Choose the city or edit preferences to change the address, diet, allergens or spending limit. Sign up to return to the same account.
2. Try “Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian.” Expand the tool trace. Inspect the cart before replying.
3. Try “make it two”. If that breaks your limit, the original cart stays intact. Clear the cart and try “show me dosa options”, then “first”.
4. Say “yes” to order. Watch the order advance every 15 seconds, or cancel before preparation. “My usual” previews the last non-cancelled order again.
5. For the large-order demo, use a ₹5,000 Bengaluru vegetarian profile. Ask for “order 6 D0001”. The ₹2,058 basket requires two separate confirmations.

The microphone fills the composer. Review the transcript and press send. The speaker toggles read-aloud. Browser support and microphone permission vary. Selected Hinglish inputs include “kuch teekha 300 ke andar”, “make it do”, “haan” and “nahi”. The local planner uses a catalogue vocabulary and dialogue rules. No model key is needed. Expect narrower language coverage than a general-purpose LLM.

## Run locally

Use Node.js 24 with npm. Run these in the repository root.

```sh
npm ci
npm run check
npm run build
npm start
```

Open [localhost:3000](http://localhost:3000). The Node adapter applies the migrations automatically and creates `var/twiggy.sqlite`. The dataset JSON is included and indexed at startup. No external database or environment secrets are needed. Use `npm run dev` to rebuild and start together.

| Setting | Default | Purpose |
| --- | --- | --- |
| PORT | 3000 | HTTP listener |
| HOST | 127.0.0.1 | Set to 0.0.0.0 inside a container |
| DB_PATH | var/twiggy.sqlite | Persistent SQLite file |
| PUBLIC_ORIGIN | http://localhost:3000 | HTTPS origin behind a reverse proxy, without a path |
| BASE_URL | unset | Test runner target. Unset runs in-process with fresh SQLite |

To run with Docker, build the supplied Dockerfile and keep the volume for the life of the deployment.

```sh
docker build -t twiggy-genie .
docker run --rm -p 3000:3000 -v twiggy-data:/app/var twiggy-genie
```

A self-hosted deployment needs one persistent Node instance, HTTPS and streaming responses without proxy buffering. For this setup, the SQLite file holds all accounts.

## Vercel deployment

The public demo runs on Vercel with a private Blob store. The web app, commerce API and MCP server use the same origin. Accounts and tokens from other installations are separate.

1. Use Node 24 and run `npm ci`, `npm run check`, `npm test` and `npm run build:vercel`. The last command builds the React client and the server module used by `api/index.mjs`.
2. In the Vercel project, connect a private Blob store. Vercel provides `BLOB_STORE_ID` and the deployment identity. Keep storage credentials out of the browser and repository. Use an isolated store for untrusted preview branches.
3. Deploy the project root using the Vite preset and the supplied `vercel.json`. The current site uses a direct project upload. For updates, include the built server module in the project ZIP, exclude `node_modules`, `var`, `.git`, and environment files, then choose the existing project in Vercel Drop. Git pushes alone do not update this deployment.
4. Redeploy after connecting storage. Check `/api/health` and run the SDK smoke test below. The health route only checks the handler. The smoke test also exercises storage and authentication.

See [Vercel Blob usage limits](https://vercel.com/docs/vercel-blob/usage-and-pricing) before a large evaluation. Run the 40-case suite locally to preserve the public demo quota.

## Connect an MCP client

Use the same base URL for the token request and the MCP endpoint. The hosted and local versions both expose `/api/eval/token` and `/mcp` at the root.

```sh
BASE=https://twiggy-genie-gilt-ten.vercel.app
# For a local server use BASE=http://localhost:3000
TOKEN=$(curl -fsS "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).token")
```

Every token request creates a separate user and returns `{"token":"..."}`. Test tokens expire in 24 hours. Keep them out of Git. Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`. Optional profile fields are `address`, `lat` and `lng`. Use the city centre or specify both coordinates. A budget is a hard limit on the final basket. Prices are whole rupees, with no added fees.

**Inspector.** Run `npx @modelcontextprotocol/inspector`. Choose Streamable HTTP, use `$BASE/mcp` expanded to the actual URL, and add the header `Authorization: Bearer <token>`. Connect, list tools and follow the examples below. A direct JSON-RPC request looks like this.

```sh
curl -fsS "$BASE/mcp" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

The official SDK test client handles initialization, schema discovery and a complete simulated order automatically.

```sh
BASE_URL="$BASE" npm run smoke
```

On Windows PowerShell use `$env:BASE_URL = "http://localhost:3000"` and then `npm run smoke`. Clear the override with `Remove-Item Env:BASE_URL` before local in-process tests.

| Tool | Example arguments | Result |
| --- | --- | --- |
| search_restaurants | `{"cuisine":"South Indian","min_rating":4,"max_price":350,"max_eta_minutes":45}` | Open restaurants and matching dishes |
| get_menu | `{"restaurant_id":"R001"}` | Compatible items and ETA |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` | Updated cart. Use `mode: "set"` with quantity zero to remove |
| view_cart | `{}` | Items, INR total and destination |
| preview_order | `{}` | Cart and one-use confirmation_id |
| place_order | `{"confirmation_id":"<from preview>"}` | Order ID, or RECONFIRM_REQUIRED and a new ID above ₹2,000 |
| track_order | `{"order_id":"<id>"}` | Current simulated state |
| cancel_order | `{"order_id":"<id>"}` | CANCELLED before preparation |

Show the preview to the human and wait for consent. Above ₹2,000 ask again before using the second ID. The first ID stops working. The SDK exposes both text and structured content. Tool failures set `isError`. An invalid or expired bearer returns HTTP 401.

## HTTP routes

All paths below are relative to the selected base. Signup takes email, password of at least ten characters and a nested profile. Login takes email and password. All commerce, profile, logout and chat routes require the bearer header.

| Method and route | Use |
| --- | --- |
| POST /api/signup, /api/login, /api/logout | Create, sign in or revoke a session |
| GET, PATCH or PUT /api/profile | Read, update or replace profile. Saving resets the cart |
| GET /api/restaurants, /api/restaurants/:id/menu | Search and menus with query parameters |
| GET or POST /api/cart | Inspect or change quantities |
| POST /api/orders/preview, /api/orders | Preview with `{}` or place with a confirmation ID |
| GET /api/orders, /api/orders/:id | Recent history or one order |
| POST /api/orders/:id/cancel | Cancel with `{}` |
| POST /api/tools/:name | Same arguments as the corresponding MCP tool |
| POST /api/chat | Send `{"message":"..." }` for tool, delta, done and error events |
| GET /api/events?order_id=… | Server-sent status changes |
| GET /api/health | Public liveness check |

## Evaluation

```sh
npm test
npm run eval
# To reproduce the measured run, leave npm start running in a second terminal.
BASE_URL=http://127.0.0.1:3000 npm run eval
```

Measured on 25 December 2026 using a local Node 24 server over HTTP, SQLite, a new test user per intent and all 40 supplied cases. The report is regenerated by `tests/eval.ts`.

| Metric | Result |
| --- | ---: |
| Successful tasks | 35/40 (87.5%) |
| Detected constraint violations | 0 |
| Mean tool calls per case | 2.95 |
| Mean chat time per case | 295.95 ms |
| Model API cost | US$0 |

The timer covers streamed chat turns, including the scripted “yes” after an eligible preview. It excludes token issuance and independent state checks. Cost covers model inference only. Hosting and device speech services are outside the measure. Local HTTP numbers do not predict internet latency. Many examples reuse the same templates across cities. The sample suite is separate from any hidden evaluation.

**What failed.** Cases 15 and 29 ask for chicken biryani in Delhi and Pune. Cases 20 and 34 ask for desserts in Mumbai and Hyderabad. The catalogue lacks those open cuisine matches. The assistant declines the exact request and offers alternatives, which this evaluation counts as unfulfilled. Case 5 requests ten paneer biryanis in Pune with a ₹400 cap. The service blocks the basket before checkout. The evaluation records the requested second-confirmation behavior as untested in that case. A separate ₹2,058 test verifies it.

**What changed after evaluation.** A refusal originally ended with an offer but the reply “yes” had no alternative selection context. Genie now stores the active limits and offers a compatible list on that follow-up. It never treats that “yes” as permission to buy a substitute. The exact-item misses remain in the report. The injected-name example also names a venue absent from the catalogue. A separate test examines all eight actual injected descriptions.

**Test coverage.** The default suite includes 15 tests covering authentication, expiration, cross-user isolation, concurrent confirmation, restricted IDs, prices, ETA, closed venues, two approvals, cancellation, swaps and more. HTTP mode skips the test that directly backdates an internal record. See [the design walkthrough](ARCHITECTURE.md) for the trust boundary, current limitations and state transitions.

## Data and image credits

The original [Twiggy Genie v1 challenge dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) supplies all catalogue IDs and intents. See [the dataset field guide](data/README.md). The photos are illustrative and are shown with a CSS crop. Photo assets and their display crops are under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- [Paneer Butter Masala – Garnished](https://commons.wikimedia.org/wiki/File:Paneer_Butter_Masala_-_Garnished.jpg) by Rohith Thulasidas
- [Masala dosa1](https://commons.wikimedia.org/wiki/File:Masala_dosa1.jpg) by Raksha.1234, Wikimedia thumbnail
- [Gulab Jamun, New Delhi](https://commons.wikimedia.org/wiki/File:Gulab_Jamun,_New_Delhi.jpg) by Bulbul10


## Publishing a fresh ZIP checkout

The optional `node publish-github.mjs` helper requires Node 24, Git and GitHub CLI. Run it from a newly extracted folder only. It asks GitHub CLI to sign in if necessary, shows the exact files and target account, and waits for the word PUBLIC before creating a **public** repository. There is no automatic submission. For an existing clone, use your usual Git workflow.

[Demo and walkthrough notes](WALKTHROUGH.md)
