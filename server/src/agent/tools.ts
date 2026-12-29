import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod/v4';
import * as stores from '../stores/service.js';
import type { DesignAdapter, OrderSummary } from '../stores/types.js';

/**
 * The agent's tools. Each has a Zod schema (validates model input) and a JSON
 * schema (sent to Claude, derived from the Zod one so they cannot drift).
 */

export interface ToolContext {
  userId: string;
}

interface ToolDef<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  /** Which store the call targets, for the activity log */
  storeOf?: (input: z.infer<S>) => string | undefined;
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
}

function tool<S extends z.ZodType>(def: ToolDef<S>): ToolDef<S> {
  return def;
}

const storeRef = z.string().describe('Store slug from list_stores, e.g. "acme-coffee"');
const imageUrl = z
  .url({ protocol: /^https?$/ })
  .describe('Public image URL ending in .jpg, .jpeg, .png or .webp; the store downloads it and sets it as the main image');
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/).describe('Hex colour like "#1E3A8A"');
const font = z
  .enum(['modern', 'system', 'serif', 'mono'])
  .describe('modern = Manrope (theme default), system = device UI font, serif = Georgia, mono = Fira Code');

/** The store's design adapter, or a clear error on platforms whose theme the API can't change. */
async function designOf(userId: string, store: string): Promise<DesignAdapter> {
  const { adapter } = await stores.getAdapter(userId, store);
  if (!adapter.design) {
    throw new Error(
      `Design changes aren't supported on ${adapter.platform} through the API. Use the theme editor in the ${adapter.platform} admin.`,
    );
  }
  return adapter.design;
}

const price = z.string().regex(/^\d+(\.\d{1,2})?$/).describe('Price as a decimal string, e.g. "19.99"');

const TOOLS = [
  tool({
    name: 'list_stores',
    description: 'List the stores you can operate (Shopify and WooCommerce), with slug, platform, status and URL. Call this first when you do not know the slug.',
    schema: z.object({}),
    run: async (_i, ctx) => ({ stores: (await stores.listStores(ctx.userId)).map(stores.publicStore) }),
  }),
  tool({
    name: 'create_woocommerce_store',
    description:
      'Create a brand-new WooCommerce shop on this machine (WordPress + WooCommerce in Docker). Takes 1-4 minutes. ' +
      'Waits until the shop is ready, then returns its slug and URL. Shopify stores cannot be created by API: ' +
      'tell the user to create a free dev store and connect it on the Stores page.',
    schema: z.object({ name: z.string().min(2).max(60).describe('Shop name, e.g. "Acme Coffee"') }),
    run: async ({ name }, ctx) => {
      const created = await stores.createWooShop(ctx.userId, name);
      const store = await stores.waitForStore(created.id, 6 * 60_000);
      if (store.status === 'failed') throw new Error(`Shop creation failed: ${store.lastError}`);
      if (store.status === 'creating') return { store: stores.publicStore(store), note: 'Still installing; check list_stores in a minute.' };
      return { store: stores.publicStore(store) };
    },
  }),
  tool({
    name: 'get_store_info',
    description: 'Get a store’s name, URL, admin URL and currency.',
    schema: z.object({ store: storeRef }),
    storeOf: (i) => i.store,
    run: async ({ store }, ctx) => (await stores.getAdapter(ctx.userId, store)).adapter.getShopInfo(),
  }),
  tool({
    name: 'list_products',
    description: 'List products, newest first. Optional name search.',
    schema: z.object({
      store: storeRef,
      search: z.string().optional().describe('Text to match in the product name'),
      limit: z.number().int().min(1).max(100).optional().describe('Default 20'),
    }),
    storeOf: (i) => i.store,
    run: async ({ store, ...opts }, ctx) => ({ products: await (await stores.getAdapter(ctx.userId, store)).adapter.listProducts(opts) }),
  }),
  tool({
    name: 'create_product',
    description: 'Create a simple product (one price). Published unless status is "draft".',
    schema: z.object({
      store: storeRef,
      name: z.string().min(1),
      price,
      description: z.string().optional().describe('HTML or plain text'),
      status: z.enum(['active', 'draft']).optional(),
      stock: z.number().int().min(0).optional().describe('Units in stock; omit to not track stock'),
      image_url: imageUrl.optional(),
    }),
    storeOf: (i) => i.store,
    run: async ({ store, image_url, ...input }, ctx) => ({
      product: await (await stores.getAdapter(ctx.userId, store)).adapter.createProduct({ ...input, imageUrl: image_url }),
    }),
  }),
  tool({
    name: 'update_product',
    description: 'Change a product’s name, price, description, status, stock or image. Only the fields you pass change.',
    schema: z.object({
      store: storeRef,
      product_id: z.string().describe('Product id from list_products'),
      name: z.string().min(1).optional(),
      price: price.optional(),
      description: z.string().optional(),
      status: z.enum(['active', 'draft']).optional(),
      stock: z.number().int().min(0).optional(),
      image_url: imageUrl.optional(),
    }),
    storeOf: (i) => i.store,
    run: async ({ store, product_id, image_url, ...changes }, ctx) => ({
      product: await (await stores.getAdapter(ctx.userId, store)).adapter.updateProduct(product_id, { ...changes, imageUrl: image_url }),
    }),
  }),
  tool({
    name: 'delete_product',
    description: 'Delete a product. Only call this after the user has clearly asked to delete that product.',
    schema: z.object({ store: storeRef, product_id: z.string() }),
    storeOf: (i) => i.store,
    run: async ({ store, product_id }, ctx) => (await stores.getAdapter(ctx.userId, store)).adapter.deleteProduct(product_id),
  }),
  tool({
    name: 'list_orders',
    description:
      'List orders, newest first. status: "open" = needs action (unpaid/unfulfilled), "completed", "cancelled", or "any". ' +
      'after/before take YYYY-MM-DD or ISO datetimes in UTC; for "today" pass after = today’s date.',
    schema: z.object({
      store: storeRef,
      status: z.enum(['open', 'completed', 'cancelled', 'any']).optional(),
      after: z.string().optional(),
      before: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional().describe('Default 20'),
    }),
    storeOf: (i) => i.store,
    run: async ({ store, ...q }, ctx) => ({ orders: await (await stores.getAdapter(ctx.userId, store)).adapter.listOrders(q) }),
  }),
  tool({
    name: 'get_order',
    description: 'Get one order with line items, customer and shipping address.',
    schema: z.object({ store: storeRef, order_id: z.string().describe('Order id from list_orders') }),
    storeOf: (i) => i.store,
    run: async ({ store, order_id }, ctx) => ({ order: await (await stores.getAdapter(ctx.userId, store)).adapter.getOrder(order_id) }),
  }),
  tool({
    name: 'update_order',
    description:
      'Act on an order: "complete" (fulfil / mark completed), "cancel", "hold" (put on hold), or "mark_paid". ' +
      'Cancelling only when the user asked for it.',
    schema: z.object({
      store: storeRef,
      order_id: z.string(),
      action: z.enum(['complete', 'cancel', 'hold', 'mark_paid']),
    }),
    storeOf: (i) => i.store,
    run: async ({ store, order_id, action }, ctx) => ({
      order: await (await stores.getAdapter(ctx.userId, store)).adapter.updateOrder(order_id, action),
    }),
  }),
  tool({
    name: 'create_page',
    description: 'Publish a content page on the storefront (About, Shipping policy, FAQ…). Body is HTML.',
    schema: z.object({ store: storeRef, title: z.string().min(1), body: z.string().min(1) }),
    storeOf: (i) => i.store,
    run: async ({ store, ...page }, ctx) => ({ page: await (await stores.getAdapter(ctx.userId, store)).adapter.createPage(page) }),
  }),
  tool({
    name: 'get_store_design',
    description: 'Read the storefront look: site title, tagline, what the homepage shows, theme colours and fonts. WooCommerce only.',
    schema: z.object({ store: storeRef }),
    storeOf: (i) => i.store,
    run: async ({ store }, ctx) => ({ design: await (await designOf(ctx.userId, store)).getDesign() }),
  }),
  tool({
    name: 'update_store_design',
    description:
      'Change how the storefront looks: site title and tagline, homepage (the product shop or latest blog posts), ' +
      'theme colours (background, text, accent for buttons and links) and fonts. Only the fields you pass change. ' +
      'Pick colours with enough contrast between text and background. WooCommerce only.',
    schema: z.object({
      store: storeRef,
      site_title: z.string().min(1).optional(),
      tagline: z.string().optional(),
      homepage: z.enum(['shop', 'latest_posts']).optional().describe('"shop" puts the product grid on the homepage'),
      colors: z.object({ background: hexColor.optional(), text: hexColor.optional(), accent: hexColor.optional() }).optional(),
      body_font: font.optional(),
      heading_font: font.optional(),
    }),
    storeOf: (i) => i.store,
    run: async ({ store, site_title, body_font, heading_font, ...rest }, ctx) => ({
      design: await (await designOf(ctx.userId, store)).updateDesign({ ...rest, title: site_title, bodyFont: body_font, headingFont: heading_font }),
    }),
  }),
  tool({
    name: 'remove_sample_content',
    description: 'Move the WordPress demo content ("Hello world!" post and "Sample Page") to the trash. WooCommerce only.',
    schema: z.object({ store: storeRef }),
    storeOf: (i) => i.store,
    run: async ({ store }, ctx) => (await designOf(ctx.userId, store)).removeSampleContent(),
  }),
  tool({
    name: 'sales_summary',
    description: 'Order count, revenue and top products for a date range (default: today, UTC). Cancelled orders are excluded.',
    schema: z.object({
      store: storeRef,
      after: z.string().optional().describe('YYYY-MM-DD, inclusive; default today'),
      before: z.string().optional().describe('YYYY-MM-DD, exclusive'),
    }),
    storeOf: (i) => i.store,
    run: async ({ store, after, before }, ctx) => {
      const { adapter } = await stores.getAdapter(ctx.userId, store);
      const from = after ?? new Date().toISOString().slice(0, 10);
      const orders = await adapter.listOrders({ status: 'any', after: from, before, limit: 100 });
      return summarise(orders, from, before);
    },
  }),
] as const;

function summarise(orders: OrderSummary[], from: string, to?: string) {
  const counted = orders.filter((o) => !/cancel|refund|failed/.test(o.status));
  const revenue = counted.reduce((sum, o) => sum + Number(o.total || 0), 0);
  const items = new Map<string, number>();
  for (const o of counted) for (const li of o.items) items.set(li.name, (items.get(li.name) ?? 0) + li.quantity);
  return {
    range: { from, to: to ?? 'now' },
    orders: counted.length,
    cancelledOrRefunded: orders.length - counted.length,
    revenue: revenue.toFixed(2),
    currency: counted[0]?.currency ?? orders[0]?.currency ?? null,
    averageOrder: counted.length ? (revenue / counted.length).toFixed(2) : '0.00',
    topProducts: [...items.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, quantity]) => ({ name, quantity })),
    truncated: orders.length === 100,
  };
}

const byName = new Map<string, ToolDef<z.ZodType>>(TOOLS.map((t) => [t.name, t as unknown as ToolDef<z.ZodType>]));

/** Tool definitions for the Messages API, in a fixed order (keeps the prompt cache stable). */
export const claudeTools: Anthropic.Beta.BetaTool[] = TOOLS.map((t) => {
  const { $schema: _drop, ...schema } = z.toJSONSchema(t.schema) as Record<string, unknown>;
  return {
    name: t.name,
    description: t.description,
    input_schema: schema as Anthropic.Beta.BetaTool.InputSchema,
  };
});

export interface ToolOutcome {
  ok: boolean;
  result: unknown;
  storeSlug?: string;
}

export async function runTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const def = byName.get(name);
  if (!def) return { ok: false, result: { error: `Unknown tool ${name}` } };
  const parsed = def.schema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, result: { error: 'Invalid input', issues: z.prettifyError(parsed.error) } };
  const storeSlug = def.storeOf?.(parsed.data);
  try {
    return { ok: true, result: await def.run(parsed.data, ctx), storeSlug };
  } catch (err) {
    return { ok: false, result: { error: err instanceof Error ? err.message : String(err) }, storeSlug };
  }
}
