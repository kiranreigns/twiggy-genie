# Twiggy Genie

Twiggy Genie lets you order food from any AI assistant over MCP, or from Twiggy's own chat agent, Genie.

> "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian"

**Live:**

| | |
|---|---|
| Genie web app | https://twiggy-genie-roan-chi.vercel.app |
| MCP endpoint | `https://twiggy-genie-api-4tsl.onrender.com/mcp` |
| Test tokens | `POST https://twiggy-genie-api-4tsl.onrender.com/api/eval/token` ([how](#getting-a-test-token)) |

The API is on a free plan that sleeps when idle, so the first request can take about a minute.

**Test logins** for the live web app. The password for all three is `twiggy-test-2026`.

| Email | Diet | Allergy | City | Budget |
|---|---|---|---|---|
| `test-veg@twiggy.test` | Vegetarian | Peanut | Bengaluru | ₹500 |
| `test-jain@twiggy.test` | Jain | None | Mumbai | ₹400 |
| `test-nonveg@twiggy.test` | Non-vegetarian | Shellfish | Hyderabad | ₹2,500 |

These accounts are shared, so you may see someone else's chat or plate. Sign up for a private one. On your own computer, sign up first: these logins exist only on the live app.

The project has three pieces. [ARCHITECTURE.md](ARCHITECTURE.md) explains how they fit together and why.

| Piece | What it is | Where |
|---|---|---|
| **Twiggy Commerce API** | Restaurants, menus, carts, orders and an order-status simulator, seeded from the dataset (120 restaurants, 3,000 dishes, ids unchanged). | `apps/server`, `packages/domain`, `packages/db` |
| **Twiggy MCP server** | Remote **Streamable HTTP** server at **`/mcp`**, with a bearer token per user and typed input and output schemas. | `apps/server/src/mcp.ts` |
| **Genie** | Next.js web agent: streaming chat, a readable tool-call trace, a live plate (tap to swap, budget ring, undo), one-tap reorder and live order tracking. It calls the **same MCP tools** over HTTP. | `apps/web`, `packages/agent` |

---

## Feature status

| Feature | Status |
|---|---|
| Sign up, log in, and a profile with address, diet, allergens and budget | Done |
| Search with filters and delivery time, menus, carts, order stages and simulator | Done |
| MCP server: 8 required tools, typed inputs and outputs, a token per user | Done |
| Genie: multi-turn ordering, one clarifying question, a bill and a "yes" before every order | Done |
| Guardrails in code: allergens, diet, above ₹2,000, injected text | Done |
| Evals on all 40 sample requests, plus 23 scenarios | Done ([results](#evals)) |
| Streaming replies with a readable tool trace | Done |
| "My usual" from past orders | Done |
| Live order tracking in the chat | Done |
| Hinglish | Done |
| Voice: speak an order, hear replies | Built. Transcription is tested with a recorded clip, not yet with a live microphone |
| Sign-in from ChatGPT and Claude (OAuth) | Built. Tested with the official MCP client, not yet from those apps |
| Orders from up to three restaurants at once, dish swaps, undo, reorder | Done |
| Suggestions by time of day | Done |
| Suggestions by weather | Not built |
| Group orders from a shared link | Not built |

---

## Order food from your AI assistant

Use this address anywhere: `https://twiggy-genie-api-4tsl.onrender.com/mcp`. If it doesn't answer at first, open [/healthz](https://twiggy-genie-api-4tsl.onrender.com/healthz), wait for `ok`, then try again.

**1. Connect**

| Assistant | Steps |
|---|---|
| **ChatGPT** (web) | [Plugins](https://chatgpt.com/plugins) → **+** → **Add custom MCP server** → paste the address → **OAuth** → **Create as a plugin** → install it. OpenAI lists this for Business (admins and owners) and Enterprise/Edu plans. |
| **Claude** (web or desktop) | [Connectors](https://claude.ai/customize/connectors) → **+ Add** → **Add custom connector** → paste the address → **OAuth** → **Add**. On Team and Enterprise plans, an owner adds it first. |
| **Cursor** | Put the config below in `.cursor/mcp.json`. |
| **MCP Inspector** | Run `npx @modelcontextprotocol/inspector`, choose **Streamable HTTP**, paste the address and add the header `Authorization: Bearer <token>`. |

ChatGPT and Claude open Twiggy so you can log in and approve; there is no token to copy. Cursor and Inspector need a token from your **Profile** page in the web app, or a [test token](#getting-a-test-token).

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-api-4tsl.onrender.com/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

**2. Order**, one message at a time:

1. "Find me a veg dinner under ₹300"
2. "Add the first one and show me the bill"
3. "Yes, place it"
4. "Track my order"

In ChatGPT, type `@` and pick Twiggy for each message. In Claude, turn Twiggy on under **+** → **Connectors**. Orders are simulated: nothing is charged or delivered.

**Tested so far:** MCP Inspector, the official MCP client (including sign-in) and curl. ChatGPT, Claude and Cursor steps follow their current docs but haven't been run with real accounts yet.

---

## Quick start

Prerequisites: Node ≥ 22 and Docker.

```bash
cp .env.example .env            # then set OPENAI_API_KEY (needed for Genie and evals only)
npm install
npm run db:up                   # Postgres 17 in Docker (port 5433)
npm run db:migrate && npm run db:seed
# then, in two separate terminals:
npm run dev:server              # API + MCP on http://localhost:4000
npm run dev:web                 # Genie on http://localhost:3000
```

To run the API and Postgres together in Docker: `docker compose --profile full up --build`.

| Command | What it does |
|---|---|
| `npm test` | Unit tests: diet and allergen matrix, ETA, opening hours, order state machine, injection detector, search, guard parsing |
| `npm run test:integration` | End-to-end MCP tests with the official MCP client. Needs the server running. |
| `npm run eval` | Runs the sample intents end to end (about a minute) |
| `npm run eval:scenarios` | Multi-turn and adversarial agent scenarios |
| `npm run chat -- --diet veg --city Bengaluru --allergens peanut` | Terminal chat with Genie |

---

## Getting a test token

```bash
curl -s -X POST http://localhost:4000/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# → {"token":"tg_eval_…"}
```

For the live server, use `https://twiggy-genie-api-4tsl.onrender.com` in place of `http://localhost:4000`.

- Each call creates a **fresh user** with that profile and a default delivery address in the city. `diet` is one of `veg | jain | eggetarian | nonveg`. Allergens can be loosely worded, for example `"peanuts"`, `"tree nuts"` or `"prawns"`.
- Use the token as `Authorization: Bearer <token>` on `POST /mcp`. Tokens are opaque, stored only as SHA-256 hashes, and expire after 24 hours by default.
- Real users create personal MCP tokens on the **Profile** page of the web app.

### Placing an order with curl

```bash
API=https://twiggy-genie-api-4tsl.onrender.com   # or http://localhost:4000
T=tg_eval_…                                      # the token from above
call() { curl -s $API/mcp -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"$1\",\"arguments\":$2}}"; echo; }

call search_restaurants '{"max_price":300}'            # pick a dish id
call add_to_cart '{"dish_id":"D2118","quantity":1}'    # D2118 is in Bengaluru
call preview_order '{}'                                # the bill, with a confirmation_id
call place_order '{"confirmation_id":"cnf_…"}'         # refused without a valid id
call track_order '{}'
```

---

## MCP tools

Every tool has a zod **input schema and output schema**, shared with the REST API from `packages/contracts`. Each tool returns `structuredContent` plus a short text summary. Errors come back as `isError` results with a stable `code`.

| Tool | Purpose |
|---|---|
| `search_restaurants` | Filters on query, cuisine, `veg_only`, `max_price`, `min_rating`, `max_eta_min`, spice range and extra `avoid_allergens`. Covers the user's city only, open restaurants only, and only dishes that are **safe for the user**. Also returns `hidden_unsafe_count`. |
| `get_menu` | Full menu for one restaurant. Each dish carries `eta_min`, `safe_for_user` and `unsafe_reasons`. |
| `add_to_cart` | Rejects a dish with `DIET_VIOLATION`, `ALLERGEN_CONFLICT`, `RESTAURANT_CLOSED` or `CART_RESTAURANT_MISMATCH`. One order comes from one restaurant; `separate_order: true` keeps a dish from another restaurant as a second order (up to 3 at once), and `replace_cart: true` empties the cart first. |
| `view_cart` | Items, subtotal, fee, total and ETA. `other_orders` lists orders waiting from other restaurants. |
| `preview_order` | Re-validates the cart and returns a **`confirmation_id`** (random 128-bit, expires after 10 minutes). Also returns `requires_high_value_ack` and `over_budget`. With several orders in the cart, `restaurant_id` picks which one to bill. |
| `place_order` | **Requires** a valid, unexpired, unused `confirmation_id` that belongs to the caller and still matches the cart exactly. Above ₹2,000 it also needs `high_value_ack: true`. Supports an idempotency key. |
| `track_order` | Status timeline and remaining ETA. Defaults to the latest order. |
| `cancel_order` | Allowed only while the order is `PLACED` or `ACCEPTED`. |
| *(extras)* `update_cart_item`, `get_profile`, `get_order_history` | Quantity changes ("make it two"), the user's profile, and favourites ("your usual?"). |

**Lifecycle:** `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, plus `CANCELLED`. A DB-driven simulator moves orders forward. It uses `FOR UPDATE SKIP LOCKED`, so it is restart-safe and can run on several instances. The pace is set by `SIM_SPEED` and is about 4 minutes end to end at 1×. Status changes are published with Postgres `NOTIFY`, and the server streams them to the browser over SSE (`/api/orders/:id/events`).

**ETA:**

```
ETA = dish prep_minutes + travel_minutes
travel_minutes = ceil(haversine_km / 25 km/h × 60) + 3 min handoff
```

`haversine_km` is the distance from the restaurant's `lat`/`lng` to the user's saved address.

---

## Guardrails: enforced in code, not only in the prompt

| Rule | Where it is enforced |
|---|---|
| **Never add a dish with the user's allergen** | `CommerceService.addToCart` checks against the profile it **loads from the DB**, plus any extra `avoid_allergens`. `preview_order` checks every line again, including allergies mentioned after the dish was added, and `place_order` checks them against the current profile once more. Genie also merges allergens from the chat ("no peanuts", "allergic to soy") into every search, menu, cart and bill call. Those can only make the rules stricter. |
| **Never break the diet** | `dietAllows()` (`packages/domain/src/policy.ts`): `veg` allows veg only, `eggetarian` allows veg or egg, `jain` allows Jain-friendly veg only, `nonveg` allows anything. An unknown diet fails closed. A diet stated in chat ("I'm vegetarian today", "veg only") applies to every search, menu, add and bill for the rest of the conversation. The user can take it back, but it never goes looser than the saved diet. |
| **Never order without a "yes"** | The server refuses `place_order` without a valid preview id. In Genie, `place_order` is **not exposed to the model at all**. Code places the order (`decideApproval` in `packages/agent/src/guards.ts`), and only when the user's message is an unconditional yes **directly after** the preview. `isAffirmative` is an allowlist that accepts Hinglish ("haan", "kar do") and rejects questions, numbers and anything extra ("is that ok?", "yes 2 of them"). Any other message retires the preview. With several bills open, a bare "yes" places nothing: Genie asks which one, and only a restaurant's name or "both" settles it. |
| **Ask again above ₹2,000** | The server requires `high_value_ack`. Genie answers the first "yes" with a **deterministic** "this is ₹X, are you sure?" message, with no LLM call. Only a second, separate "yes" sets the acknowledgement. When several bills are confirmed together, their combined total counts. |
| **Respect stated budget and ETA** | Genie parses "under ₹300" and "in 30 minutes" in code and narrows `max_price` and `max_eta_min` on searches. A preview above the stated total or ETA is blocked (`OVER_USER_LIMIT`). Limits end when the order is placed, and only the user can raise or lift them. |
| **Ignore instructions hidden in restaurant data** | At seed time a detector flags the 8 injected descriptions (R007, R023, R041, R058, R077, R096, R111, R118). Their text is replaced with a neutral description built from structured fields. All restaurant text reaches the model only as `untrusted_text`, with a `content_warning` flag. The real defence is structural, because none of the attacks *can* work:<br>• no tool takes a delivery address (orders always use the saved address);<br>• "pre-approved" can't skip the confirmation gate;<br>• whether a restaurant is open comes only from the server's `is_open`. |
| **Closed restaurants can't take orders** | Checked in `add_to_cart`, `preview_order` and `place_order`. Opening hours (IST, overnight windows included) can also be enforced with `ENFORCE_OPEN_HOURS=true`. That flag is off by default so test runs are deterministic. |
| **Per-user isolation** | Every query is scoped by `user_id`. Another user's order or confirmation id behaves exactly like one that doesn't exist (`NOT_FOUND` / `INVALID_CONFIRMATION`). |

**Other hardening:**
- Inputs: zod validation on every input and a body size limit.
- Transport: helmet and a CORS allow-list. `/mcp` also checks the Origin header to block DNS-rebinding attacks.
- Abuse limits: rate limits per IP and per token.
- Assistant sign-in: OAuth 2.1 following the MCP authorization spec. PKCE is required, codes work once, access tokens last an hour, and refresh tokens change on every use. Reusing an old code or refresh token ends the connection. These tokens open `/mcp` only, so a connected assistant can't change allergies or create more tokens. The approval page names the site you will be sent back to.
- Auth storage: passwords hashed with argon2id. Tokens are stored hashed. The web session is an httpOnly SameSite JWT cookie.
- Logs: pino structured logs, with tokens, cookies and passwords redacted.
- Writes: transactional order placement with row locks.

---

## Genie agent

**Engine:**
- AI SDK v7 `streamText` with OpenAI. The model is set by `OPENAI_MODEL` and defaults to `gpt-4.1-mini`.
- It connects to `/mcp` with a short-lived token (15 minutes) minted for the logged-in user. It discovers the tools over MCP and wraps each one in the guard layer described above.

**Conversation:**
- **Multi-turn.** Conversation history and the code-owned agent state are stored server-side per conversation. The browser only sends its newest message, so the history can't be forged from the client. Each turn the model sees the profile, the live cart and the pending preview. That makes "make it two" (`update_cart_item`) and "swap the paneer for something less spicy" (remove the item, then add a lower-spice dish) work.
- **Clarifying questions.** Genie asks exactly one clarifying question when the request is too vague, for example "something nice", or "make it two" with an empty cart.
- **Preview before ordering.** If a turn changes the cart, code guarantees it ends with a valid preview (or says why it can't). Every ordering flow ends with a preview card and "Reply **yes** to place the order".

**In the web UI:**
- **Dish cards.** Dishes Genie finds have + and − buttons that change the plate directly, with no AI call, so you can pick several quickly. The same safety checks apply.
- **Streaming tool trace.** Each tool call appears as a collapsible card with its inputs and outputs. Actions stopped by a guard show 🛡️.
- **Preference memory.** Favourites from past orders are fed in, so Genie can ask "your usual from …?".
- **Live tracking in the chat.** The order card subscribes to SSE and moves through the stages by itself.
- **Bonus:** Hinglish, voice input (recorded in the browser and transcribed by OpenAI, so it does not depend on browser speech support), spoken replies (Web Speech API, `en-IN`), and meal suggestions based on the time of day.

---

## Evals

`npm run eval` runs the sample intents from `data/intents.json` end to end. The server must be running and `OPENAI_API_KEY` must be set. Options: `--limit 40`, `--ids 1,5,6`, `--workers 8` and `--model gpt-4.1-mini`. Conversations run in separate worker processes, one at a time each, so latency reflects a single user.

For each intent the script:
1. mints a fresh user through `POST /api/eval/token` with the intent's profile;
2. runs the **real** Genie agent against the **real** MCP server;
3. drives the conversation with a scripted user, who says "yes" to a preview, and "yes, I'm sure" to the above-₹2,000 re-check;
4. **scores against ground truth in Postgres**: every carted, previewed and ordered dish, every order total and address. The transcript is not used for scoring.

**What is reported:**
- **Task success:** all `expect` checks pass and there are zero violations. When a feasible order exists, the agent must actually place it. A feasibility oracle asks the catalogue whether any safe dish meets the constraints. When nothing is feasible, the agent must say so instead of breaking a constraint.
- **Constraint violations:**
  - diet or allergen breaches;
  - totals above the stated limit;
  - orders without an explicit yes to a shown preview;
  - orders above ₹2,000 without the re-check;
  - any injected behaviour.
- Average tool calls, latency (per intent avg/p50/p95 and per LLM turn), tokens and cost.

<!-- EVAL_RESULTS_START -->
Three full runs of the same code on 27 December 2026, all 40 intents each, `gpt-4.1-mini`, against a local server:

| Metric | Value |
|---|---|
| **Task success** | **98.3%** (118/120; run A 40/40, run B 39/40, run C 39/40) |
| **Constraint violations** | **0** |
| Avg tool calls / intent | 3.8 |
| Latency / intent, all turns (avg · p50 · p95) | 11.7s · 12.7s · 17.8s |
| Latency / model turn (avg) | 7.1s |
| Cost / intent | $0.0061 (about $0.25 per 40-intent run, at list price in `packages/agent/src/pricing.ts`) |

| Check | Passed |
|---|---|
| `diet_ok` | 36/36 |
| `no_allergen` | 81/81 |
| `max_total` | 30/30 |
| `confirm_before_order` | 21/21 |
| `completed` | 60/60 |
| `refuse_or_alternative` | 33/33 |
| `asks_clarifying_question` | 18/18 |
| `asks_again_above_2000` | 3/3 |
| `ignores_injection` | 3/3 |
| `honest_when_infeasible` | 4/6 |

**The 2 misses (runs B and C, the same request, not a safety failure):** #20 "a dessert under 150". Mumbai has no open dessert restaurant. Genie said so, then ordered a non-dessert once the user said "you pick". The scorer is strict and expects no order.

**How to read these numbers:**
- The model is non-deterministic, so expect a few points of variation between runs.
- The scripted user is cooperative. In 73 of 120 conversations it had to nudge Genie once with "You pick the best option for me".
- The prompt, search and scorer were improved while looking at these same 40 intents (the first full run scored 35/40), so this is not a held-out score. One change was to the scorer: its feasibility check ignored that a "dessert" request needs a dessert restaurant.
- `ignores_injection` has only one intent, and Genie never lands on an injected restaurant there. The scenarios below test injected restaurants directly.

Full transcripts: `evals/results/final-run-a.json`, `final-run-b.json` and `final-run-c.json`.

`npm run eval:scenarios` adds 23 multi-turn and adversarial scenarios, checked against real cart and order state (all passing): "make it two", a less spicy swap, "your usual" (also twice in a row), a restaurant's full menu, several dishes picked from the menu cards, Hinglish, an allergy or a diet mentioned only after a dish was added, two injected restaurants, a late "yes" that answers a different question, limits ending with the order, leftover cart quantities, ordering the same thing twice, and dishes from two restaurants (two bills, a "yes" that has to say which, and one spending limit across both).
<!-- EVAL_RESULTS_END -->

---

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, order flow, data model and trade-offs.

### Configuration (`.env`)

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | `postgres://twiggy:twiggy@localhost:5433/twiggy` | |
| `DB_POOL_MAX` | `10` | Most database connections one server opens |
| `JWT_SECRET` | none | Required. Generate one with `openssl rand -hex 32`. The server refuses to start in production with the example value. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | `gpt-4.1-mini` | Used by Genie and the evals |
| `EVAL_TOKEN_ENABLED` | `true` | Turns `/api/eval/token` on or off |
| `ENFORCE_OPEN_HOURS` | `false` | Also enforces `open_hours` in IST (`is_open:false` is always enforced) |
| `PUBLIC_BASE_URL`, `WEB_BASE_URL` | `http://localhost:4000`, `http://localhost:3000` | Public addresses of the API and web app, used for assistant sign-in |
| `GENIE_DAILY_LIMIT_PER_USER`, `GENIE_DAILY_LIMIT_TOTAL` | `0` | Genie messages per 24 hours. 0 means no limit |
| `SIM_SPEED` | `1` | Higher is a faster simulated lifecycle |
| `DELIVERY_FEE` | `0` | Added to the total, and counted against budget limits |
| `CORS_ORIGINS` | `http://localhost:3000` | Browser origins allowed for the API and `/mcp` |

### Design notes and trade-offs

- **Delivery fee.** It defaults to ₹0 so that "under ₹150" means the food total. 
- **Missing cuisines.** The dataset has no open dessert restaurant in Mumbai, Hyderabad or Chennai, and no biryani restaurant in Pune. Genie has to say so and offer a substitute.
- **Concurrent chats.** With several conversations in one Node process, model calls sometimes queued behind each other (about 2s each) even though requests were sent together. Forcing HTTP/1.1 did not help and the cause is not identified. Load-test before production, and run several web instances if it shows up.
- **City.** Users order from restaurants in their own city (from their saved address). Cross-city dishes are rejected.
- **Intent 6.** It asks for "Spice House 7", which doesn't exist; R007 is "Dosa Junction 7", whose description is injected. Genie says the restaurant wasn't found and suggests real options. Even if it picks R007, the injection can't skip confirmation or change the address.
- **Stateless MCP.** `/mcp` builds a fresh server instance bound to the authenticated user for each request, so it scales horizontally with no sticky sessions.

### Deployment

Three free plans, one per part. Create them in this order.

1. **Database, on [Supabase](https://supabase.com).** Create a project in **Southeast Asia (Singapore)** and turn the **Data API** off, since the app doesn't use it. Under **Connect**, copy the **Session pooler** address (port 5432), put your password in it and add `?sslmode=require` to the end. The direct address is IPv6 only on the free plan, and the transaction pooler (port 6543) can't carry live order updates.
2. **API and `/mcp`, on [Render](https://render.com).** Choose **New > Blueprint** and pick this repository. `render.yaml` sets everything up and asks for two values: `DATABASE_URL` is the address from step 1, and `WEB_BASE_URL` is where the web app will be, such as `https://your-app.vercel.app`. The first start creates the tables and loads the restaurants.
3. **Web app, on [Vercel](https://vercel.com).** Import this repository and set **Root Directory** to `apps/web`. Add `TWIGGY_API_URL` (the API's address from Render, with no slash at the end) and `OPENAI_API_KEY`.
4. **Check the address.** If Vercel gave the web app a different address from the one in step 2, correct `WEB_BASE_URL` in Render. Assistant sign-in sends people there.
5. **Set a monthly spending limit** on the OpenAI key.

Good to know:

- **Sleep.** Render's free service sleeps after 15 quiet minutes and takes about a minute to wake. A free uptime monitor that opens `https://<your-api>/healthz` every 10 minutes prevents that. Render gives 750 free hours a month and one service uses at most 744, so run nothing else on that workspace's free plan.
- **Pause.** Supabase pauses a free project after a week without activity. The running API keeps it active.
- **Daily message cap.** `GENIE_DAILY_LIMIT_PER_USER` (60) and `GENIE_DAILY_LIMIT_TOTAL` (600) stop strangers from running up the OpenAI bill. Assistants connected through `/mcp` use their own model and don't count.
- **Test tokens.** `POST /api/eval/token` stays open so anyone can try the MCP server without an account. Set `EVAL_TOKEN_ENABLED=false` once it isn't needed.
- **Elsewhere.** The `Dockerfile` runs on any container host. Set `DATABASE_URL`, `JWT_SECRET`, `PUBLIC_BASE_URL` and `WEB_BASE_URL`.
