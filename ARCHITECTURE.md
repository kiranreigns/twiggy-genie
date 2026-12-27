# Architecture

Twiggy Genie takes food orders from any AI assistant over MCP and from its own web agent, Genie. This page explains how the parts fit together and why. Setup, tokens, guardrails and eval results are in the [README](README.md).

## The one idea that shapes everything

**A language model may suggest an order, but it can never decide that one is safe or place it.** Diet, allergies, prices, opening status and confirmation are checked in ordinary code, next to the database. A confused model, a hostile restaurant description or an unknown MCP client all meet the same checks.

## System overview

```
            ┌─────────────── Claude / ChatGPT / Cursor / Inspector ───────────────┐
            │                                                                     │ Bearer tg_…
 Browser ──▶ apps/web (Next.js)                                                    ▼
   │         ├─ /api/chat  ── packages/agent (Genie: AI SDK + guard layer) ──▶ POST /mcp ─┐
   │         └─ /api/*     ── same-origin proxy (cookie session, SSE passthrough) ──┐     │
   │                                                                              ▼     ▼
   └──────── SSE order events ◀──────────────────────────── apps/server (Fastify) ──────────
                                                              ├─ REST: auth, profile, tokens, cart, orders, conversations
                                                              ├─ MCP: 8 required tools + 3 extras (stateless Streamable HTTP)
                                                              ├─ OAuth 2.1 sign-in for assistants
                                                              ├─ simulator worker + LISTEN/NOTIFY fan-out
                                                              └─ packages/domain ── packages/db (Drizzle) ── Postgres
```

| Part | Job | Must not |
|---|---|---|
| `packages/contracts` | Zod schemas, error codes and the injection detector, shared by every other part | hold business logic |
| `packages/db` | Tables, migrations and the dataset seed | decide anything |
| `packages/domain` | All the rules: search, ETA, diet and allergen policy, cart, preview, placing, order stages, simulator, users, OAuth | know about HTTP, MCP or models |
| `apps/server` | REST, `/mcp`, OAuth and live events, as thin adapters over the domain | repeat or relax a rule |
| `packages/agent` | Genie: the model loop and the guard layer around its tools | touch the database |
| `apps/web` | Interface and chat route | hold secrets in the browser |
| `evals` | Runs the real agent against the real server and scores the database | score what the agent claims |

Genie has no private route to the data. It is an MCP client like any other, so using Genie also exercises the public server.

## How an order is placed

```mermaid
sequenceDiagram
    actor U as User
    participant G as Genie guard layer
    participant M as Model
    participant S as MCP server and domain
    participant D as Postgres
    U->>G: "something spicy under ₹300, no peanuts"
    G->>G: read limits and allergies from the text
    G->>M: message, profile, live cart
    M->>G: search, add_to_cart, preview_order
    G->>S: same calls, limits tightened
    S->>D: check diet, allergens, open status, then save preview
    S-->>U: bill with a confirmation id
    U->>G: "yes"
    G->>G: is this a plain yes, directly after the bill?
    G->>S: place_order(confirmation id)
    S->>D: lock, re-check everything, use up the id, create the order
    S-->>U: order placed, then live updates
```

The model takes no part after the bill is shown: `place_order` is not among its tools.

A confirmation id is random, belongs to one user, expires, works once and is tied to a hash of that restaurant's part of the cart. If the cart changes, the id stops working. Placing happens in one transaction with row locks, so two simultaneous confirmations can't create two orders. Totals above ₹2,000 also need `high_value_ack`, which Genie sets only after a second yes.

Other MCP clients bring their own model, so Genie's guard layer isn't there. The server still enforces diet, allergens, closed restaurants, confirmation ids and the ₹2,000 acknowledgement. Whether a person really said yes is then up to that client.

## Data model

```mermaid
erDiagram
    users ||--o{ addresses : has
    users ||--o{ api_tokens : has
    users ||--o{ oauth_grants : approves
    oauth_clients ||--o{ oauth_grants : receives
    users ||--o| carts : has
    users ||--o{ cart_items : holds
    users ||--o{ order_previews : is_shown
    order_previews ||--o| orders : becomes
    users ||--o{ orders : places
    orders ||--|{ order_items : contains
    orders ||--|{ order_events : records
    users ||--o{ conversations : has
    conversations ||--o{ messages : contains
    restaurants ||--|{ dishes : serves
```

- **Ownership.** Every personal row leads back to a user, and every query is scoped by `user_id`. Another user's order looks exactly like one that doesn't exist.
- **Snapshots.** Orders keep the names, prices, allergens and address as they were when placed.
- **Money** is stored as whole rupees, so there is no rounding.
- **Secrets.** Passwords use argon2id. Tokens, codes and refresh tokens are stored only as hashes.
- **Row-level security** is on for every table with no public policies, so Supabase's public API can't read them.

## Search and delivery time

The catalogue is small and never changes while running, so search works on a copy in memory. Carts, previews and orders always go to Postgres.

Delivery time is the dish's prep time, plus travel at 25 km/h over the straight-line distance, plus 3 minutes for handover.

A search returns a few dishes per restaurant to keep model calls small. `get_menu` returns the whole menu, and Genie uses it when asked for one.

## Order stages and live tracking

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, with cancelling allowed until cooking starts. A worker checks every 2 seconds for orders due to move on. It works from the database and skips rows another worker has locked, so it survives restarts and can run on several servers. Each change is announced through Postgres `NOTIFY`, and every server passes it to its connected browsers over SSE.

## Genie's memory

The server stores the conversation, the open bills and the limits you stated. The browser sends only its newest message, so nobody can forge history or a confirmation. Limits such as "under ₹300" end with the order. Allergies mentioned in chat stay for the whole conversation and can only make the rules stricter.

## Signing in

| Who | How |
|---|---|
| Web user | Password, then an httpOnly session cookie |
| Genie | A 15-minute token made for each message |
| Developer tools | A personal token from the profile page |
| ChatGPT, Claude and similar | OAuth 2.1 with PKCE: 1-hour access tokens and refresh tokens that change on each use |
| Automated tests | `POST /api/eval/token` creates a fresh user |

## Hosting

Vercel runs the web app, Render runs the API as one Docker container, and Supabase runs Postgres. The API needs a long-running process for the simulator and live updates, so it isn't on serverless functions.

## Decisions and their costs

| Decision | Why | Cost |
|---|---|---|
| Rules live in the domain layer | Every way in gets the same protection | Genie must handle refusals it didn't expect |
| A strict list of phrases counts as "yes" | A wrong order is worse than asking again | Unusual ways of agreeing are asked again |
| Stateless `/mcp` | Any server can answer any request | A new server object for each request |
| One order per restaurant, up to three at once | Each kitchen cooks and delivers separately | Several bills for one craving |
| `gpt-4.1-mini` | Cheap and good enough, because safety doesn't depend on it | It sometimes picks a poor substitute |
| Search in memory | Fast and simple for 3,000 dishes | A changing catalogue would need indexed search in Postgres |

## Known limits

- The free API sleeps after 15 quiet minutes and takes about a minute to wake. It is one small instance and can fail requests under heavy parallel load.
- Rate limits are counted in each server's memory. Several servers would need a shared store such as Redis.
- Payment and delivery are simulated.
- Travel time ignores roads and traffic.

## Testing

Unit tests cover the rules. Integration tests run a real MCP client and the OAuth flow against a running server. Scenarios hold multi-turn and hostile conversations and check the resulting cart and orders. The evals run all 40 sample intents and score them from the database.
