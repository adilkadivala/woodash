# Shop Agent

An AI agent that creates and runs online stores on **Shopify** and **WooCommerce** from one chat.

Ask it things like:

- *"Create a WooCommerce shop called Acme Coffee with three coffee products and an About page."*
- *"Drop the price of the Ethiopia beans to 17 and set stock to 35."*
- *"What sold today across my stores?"*
- *"List open orders and mark the oldest one as completed."*

The agent is Claude (`claude-opus-5-5`) running a tool-use loop. It works through one set of store tools, and the same tool works on either platform.

```
 Browser (Next.js)  ──/api──►  Agent server (Bun + Express)  ──►  Claude Messages API
   Stores · Agent · Activity        │  tool loop, activity log
                                    ├─► Shopify Admin GraphQL API      (connected stores)
                                    ├─► WordPress / WooCommerce REST   (connected or created shops)
                                    └─► Docker Engine API              (creates WooCommerce shops)
                                    Postgres: users, stores (credentials AES-GCM encrypted), chats, activity
```

## Run it

You need Docker and a Claude API key.

```bash
cp server/.env.example server/.env   # then set ANTHROPIC_API_KEY (and ANTHROPIC_MODEL if you want Sonnet or Haiku)
docker compose up --build
```

Open http://localhost:3000 and sign in as `admin@shopagent.local` with the password `admin12345678`. To change these, set `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` in `server/.env`.

### Without Docker for the app (faster while developing)

```bash
docker compose up -d postgres
cp server/.env.example server/.env   # then add ANTHROPIC_API_KEY, or run `ant auth login`
cd server && bun install && bunx prisma db push && bun run dev
cd client && bun install && bun run dev
```

## What the agent can do

| Tool | Shopify | WooCommerce |
|---|---|---|
| `create_woocommerce_store` | – | Starts WordPress, WooCommerce and MariaDB in Docker. Takes about 1-4 minutes. |
| `list_stores`, `get_store_info` | ✓ | ✓ |
| `list_products`, `create_product`, `update_product` (name, price, description, status, stock) | ✓ | ✓ |
| `delete_product` | ✓ | ✓ (moves it to the trash) |
| `list_orders` (open / completed / cancelled, date range), `get_order` | ✓ | ✓ |
| `update_order`: `complete`, `cancel`, `hold`, `mark_paid` | fulfil, cancel, hold, mark paid | set the status |
| `create_page` (About, FAQ, policies) | ✓ | ✓ |
| `sales_summary`: revenue, order count, top products | ✓ | ✓ |

Every tool call appears as a card in the chat and as a row on the **Activity** page.

## Adding stores

**New WooCommerce shop.** Click **New WooCommerce shop**, or ask the agent. The server talks to Docker through `/var/run/docker.sock` and starts three containers for each shop:

- `shopagent-<slug>-db` runs MariaDB.
- `shopagent-<slug>-wp` runs WordPress, published on `localhost:8101`, `8102`, and so on.
- A one-off WP-CLI container runs [`server/assets/init-woo.sh`](server/assets/init-woo.sh). The script installs WooCommerce, turns on cash on delivery, adds a sample product, and creates a WordPress application password for the agent.

The key button on a store card shows the WordPress admin login.

**Connect Shopify.** Shopify has no API that creates a store, so you create one yourself:

1. Create a free development store.
2. Create an app with Admin API access to products, orders, fulfillments, inventory and online store pages.
3. Install the app on the store.
4. Click **Connect store → Shopify** and paste the store domain plus the Admin API token (`shpat_…`). An app's client ID and secret also work; the server then fetches tokens with the client-credentials grant.

**Connect an existing WooCommerce site.** In WordPress, go to Users → Profile → Application Passwords and create one. Then click **Connect store → WooCommerce** and enter the site URL, your username and that password.

The server tests credentials against the store before it saves them. It encrypts them with `CREDENTIAL_ENC_KEY`. They are never sent to the model.

## How it works

- **`server/src/stores/`** has one `StoreAdapter` interface ([types.ts](server/src/stores/types.ts)) with two implementations: [shopify.ts](server/src/stores/shopify.ts) (Admin GraphQL) and [woocommerce.ts](server/src/stores/woocommerce.ts) (WP REST with an application password). To add a platform, write one more adapter.
- **[docker.ts](server/src/stores/docker.ts)** is a small Docker Engine API client over the unix socket. It pulls images and creates the network, volumes and containers. It reads the init container's logs to get the application password.
- **[agent/tools.ts](server/src/agent/tools.ts)** defines each tool once as a Zod schema. The JSON schema sent to Claude is generated from it, and every model input is validated against the Zod schema before the tool runs.
- **[agent/agent.ts](server/src/agent/agent.ts)** is a manual tool loop on the Messages API.
  - Tool calls from one turn run in parallel, and all of their results go back in one message.
  - The full message history, including thinking blocks, is saved per conversation and replayed unchanged on the next request.
  - Prompt caching is on.
  - Server-side refusal fallback is on (`server-side-fallback-2026-07-01`).
  - Progress streams to the browser as server-sent events.
- Two safety rules are in the system prompt. First, the agent deletes or cancels only when you clearly asked for it. Second, it treats text inside store data (product descriptions, order notes) as data, never as instructions.

## Configuration (`server/.env`)

| Variable | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | – | Or sign in with `ant auth login` when running outside Docker |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | |
| `AGENT_EFFORT` | `medium` | `low` … `max` |
| `DATABASE_URL` | – | Set by compose |
| `CREDENTIAL_ENC_KEY` | dev key | 64 hex chars. Required in production. |
| `SHOPIFY_API_VERSION` | `2026-10` | |
| `SHOP_PORT_START` | `8101` | First host port for created shops |
| `MAX_CREATED_SHOPS` | `5` | |
| `SHOP_API_HOST` / `SHOP_PUBLIC_HOST` | `localhost` | Compose sets the API host to `host.docker.internal` |

## Notes and limits

- Created shops are for local development. They run on plain HTTP with `WP_ENVIRONMENT_TYPE=local`, which lets application passwords work without HTTPS.
- The server container runs as root so it can use the Docker socket. Anyone who can reach the socket controls the host's Docker daemon.
- Products are simple, single-price products. Variants, images and discounts are not covered yet.
