# How Twiggy Genie makes an order

Two front doors share one implementation. The browser sends a message to the local planner. Any external assistant with a Twiggy token speaks Streamable HTTP directly. Both use the official TypeScript SDK.

```mermaid
flowchart TD
    UI[React chat and cart] -->|POST /api/chat| P[Intent and dialogue planner]
    P -->|SDK in-memory client| M[MCP server]
    A[External SDK client] -->|Bearer POST /mcp| M
    UI -->|REST cart and profile| R[Commerce routes]
    M --> T[Typed commerce tools]
    R --> T
    T --> C[Read-only JSON catalogue]
    T --> U[User state and orders]
    U -->|Authenticated SSE| UI
```

## Module map

| File | Responsibility |
| --- | --- |
| `main.ts` | Node HTTP adapter, built asset allowlist and streaming bridge |
| `server/api.ts` | Request routing, token validation, REST and event streams |
| `server/catalog.ts` | Profile validation, city centres, distance, restrictions and menu projection |
| `server/store.ts` | Sessions, account creation, optimistic concurrency and write batching |
| `server/sqlite.ts` | File-backed SQLite adapter and migrations for the portable build |
| `server/commerce.ts` | All eight tools, input/output schemas, cart invariants and order clock |
| `server/mcp.ts` | SDK transport, structured results, error mapping and tracing |
| `server/agent.ts` | Intent extraction, dialogue state, search, ranking and explicit consent |
| `app/page.tsx` | Guest and account flows, speech, live quantities, chat and tracking |

## How Vercel stores account data

Vercel serves the Vite output. Both `/mcp` and `/api/*` route to `api/index.mjs`, which loads the bundle built from `vercel-entry.ts`. The function executes the same Fetch API, planner, tools and SQLite migrations used locally.

Each account has one private Blob object. Guest IDs are random. A registered account uses a digest of its normalized email for lookup. A prefix on the bearer selects the object. It grants no authority by itself. The rest of the bearer is a random session secret validated by the usual digest and expiry check. The store uses the deployment identity. Guest objects expire one day after their last write. Guest sessions still expire 24 hours after issuance.

For each request the function loads the latest uncompressed snapshot into an isolated in-memory SQLite database. Before acknowledging a write it saves the resulting rows with a conditional Blob write against the version read at the start of the operation. A new object must not overwrite an existing one. A stale writer gets a conflict and must refresh. The order row and consumed confirmation are part of the same snapshot. Different accounts never compete for one shared object. The order stream periodically rechecks storage for cancellations.

This strategy suits a small demonstration. Its cost grows with order history, because each update rewrites one account. For larger workloads, use a transactional managed SQL database and retain the revision checks. Local deployments use one persistent SQLite file.

The web build contains no restaurant JSON, database credentials or test token. Dishes and restaurants retain the supplied IDs. The planner never reads the expected eval answers.

## The trust boundary

A fresh test identity has no email and a 24-hour session. Registered accounts use per-password random salts and PBKDF2-SHA256 with 100,000 iterations. A random session secret is issued at sign-in for seven days. Only its SHA-256 digest is stored. The browser keeps the bearer in local storage. Logout deletes the session record. Treat stored browser tokens as sensitive and use fictional contact and delivery details for this demo.

Every authenticated query starts with the session’s user ID. No cart tool accepts another user's ID. Order history, tracking and cancellation include the account in the SQL predicate. Validation runs server-side on every mutation, including tool calls made without the chat UI. Structured schemas reject unexpected fields such as a client-supplied price. Restaurant descriptions are removed by field projection before menu search or tool serialization. Text in those fields never enters a system prompt, command or confirmation.

### Data model

- `users` holds a unique email when registered, a password verifier, a validated profile, a small JSON cart and conversation state, and a monotonic revision.
- `sessions` maps a bearer digest to an account and expiration.
- `orders` stores a random order ID, owner, creation and optional cancellation time, plus a snapshot of menu prices, items and delivery details. A composite index serves account history.
- The versioned JSON catalogue is immutable and indexed in memory. This avoids loading 3,000 rows on every query.

## Search and constraints

Delivery time is the dish’s prep minutes plus the ceiling of great-circle kilometres divided by 25 km/h and converted to minutes. Cart prep uses the slowest item because a single kitchen works in parallel. The city centre is the fallback coordinate. Address text is a label, with optional latitude and longitude for precise simulation. Store availability uses the supplied `is_open` flag. The simulator does not change opening hours with the wall clock.

Vegetarian excludes egg and meat. Jain requires vegetarian and the Jain flag. Eggetarian allows vegetarian and egg. Non-vegetarian has no diet exclusion. All profiles exclude declared allergens. Known ingredient names add conservative tags, for example paneer implies dairy. The catalogue is synthetic and cannot establish kitchen cross-contact. The basket limit is the lower of the profile budget and a stated temporary limit. A restaurant mismatch, closed venue, restricted item, impossible ETA or excessive basket fails before a cart write.

## When Genie asks

The agent matches normalized phrases against the catalogue, extracts numeric and dietary constraints and consults the current cart. A quantity without a target receives one question. Browsing returns numbered choices. A sufficiently specific request can add a compatible item. An unavailable request offers a follow-up without silently changing the dish. A swap builds and validates the full replacement cart before committing it. The order history supports “my usual”. Suggestions can rank breakfast or evening snacks by Indian time.

The local planner is deterministic, with English and selected Hinglish phrases. It does not call a generative model. This limits open-ended paraphrases and complex combinations. An external assistant can provide richer language understanding through MCP. Safety remains in the shared service. Speech recognition fills the text field for review. Spoken replies are opt-in and depend on the browser.

## Why confirmation belongs in code

```mermaid
stateDiagram-v2
    [*] --> Cart
    Cart --> Previewed: preview_order
    Previewed --> Cart: Edit, expiry or decline
    Previewed --> Placed: Valid approval up to ₹2000
    Previewed --> ReviewAgain: First approval above ₹2000
    ReviewAgain --> Cart: Edit or expiry
    ReviewAgain --> Placed: New ID and second approval
    Placed --> [*]
```

Preview creates a random one-use ID, a five-minute expiry and a serialized server-calculated snapshot inside the owner’s state. The chat planner will only use a chat-issued preview and a direct affirmative response. Place rechecks the preview and rebuilds the basket. A large purchase rotates the ID without writing an order on the first approval. A client cannot supply a Boolean to skip this step. External assistants must still collect human consent. Possession of an ID alone cannot prove what someone said to an external assistant.

The conditional order insert selects the user at the expected revision. A conditional update clears the cart, consumes the ID and increments that revision in the same database transaction. When two requests race, only one revision can win. Tests exercise this with simultaneous SDK calls. Retrying a successful placement is rejected.

## Status and failure handling

Elapsed server time yields PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED at 0, 15, 30, 45 and 60 seconds. Only the first two states allow cancellation. The cancellation timestamp overrides the clock. Chat streams tool events and reply fragments. A separate authenticated event stream samples one order every two seconds and emits changed states. Reloading restores the cart and order history. The chat transcript is held in the current tab.

For production traffic, add abuse protection to public token issuance, stronger account recovery and browser session handling, retention limits for guest accounts and a real routing service. The single-process SQLite version needs persistent disk. This is a simulated ordering system with no payment or restaurant integration.
