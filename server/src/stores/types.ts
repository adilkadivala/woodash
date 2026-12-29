/**
 * One interface for every shop platform. The agent's tools call these methods
 * and never see platform-specific APIs, so adding a platform means adding one adapter.
 */

export type Platform = 'shopify' | 'woocommerce';

export interface ProductSummary {
  id: string;
  name: string;
  price: string | null;
  status: string;
  stock: number | null;
  url?: string | null;
}

export interface OrderSummary {
  id: string;
  number: string;
  status: string;
  total: string;
  currency: string;
  createdAt: string;
  customer?: string | null;
  items: { name: string; quantity: number }[];
}

export interface ShopInfo {
  name: string;
  platform: Platform;
  url: string;
  currency: string;
  [extra: string]: unknown;
}

export interface NewProduct {
  name: string;
  price: string;
  description?: string;
  status?: 'active' | 'draft';
  stock?: number;
  /** Public URL of an image; the store downloads it and sets it as the main product image. */
  imageUrl?: string;
}

export interface ProductChanges {
  name?: string;
  price?: string;
  description?: string;
  status?: 'active' | 'draft';
  stock?: number;
  /** Replaces the main product image. */
  imageUrl?: string;
}

export interface OrderQuery {
  limit?: number;
  /** Platform-neutral filter: open (needs action), completed, cancelled, any */
  status?: 'open' | 'completed' | 'cancelled' | 'any';
  /** ISO date or datetime, inclusive */
  after?: string;
  /** ISO date or datetime, exclusive */
  before?: string;
}

/** What the agent can do to an order, on any platform. */
export type OrderAction = 'complete' | 'cancel' | 'hold' | 'mark_paid';

export interface StoreAdapter {
  readonly platform: Platform;
  getShopInfo(): Promise<ShopInfo>;
  listProducts(opts: { limit?: number; search?: string }): Promise<ProductSummary[]>;
  createProduct(input: NewProduct): Promise<ProductSummary>;
  updateProduct(id: string, changes: ProductChanges): Promise<ProductSummary>;
  deleteProduct(id: string): Promise<{ deleted: string }>;
  listOrders(query: OrderQuery): Promise<OrderSummary[]>;
  getOrder(id: string): Promise<OrderSummary & Record<string, unknown>>;
  updateOrder(id: string, action: OrderAction): Promise<OrderSummary>;
  createPage(input: { title: string; body: string }): Promise<{ id: string; title: string; url: string | null }>;
  /** Look and feel. Only on platforms whose theme can be changed through the API. */
  design?: DesignAdapter;
}

export type FontChoice = 'modern' | 'system' | 'serif' | 'mono';

export interface StoreDesign {
  title: string;
  tagline: string;
  homepage: 'shop' | 'latest_posts' | 'page';
  colors: { background?: string; text?: string; accent?: string };
  bodyFont?: string;
  headingFont?: string;
}

export interface DesignChanges {
  title?: string;
  tagline?: string;
  homepage?: 'shop' | 'latest_posts';
  colors?: { background?: string; text?: string; accent?: string };
  bodyFont?: FontChoice;
  headingFont?: FontChoice;
}

export interface DesignAdapter {
  getDesign(): Promise<StoreDesign>;
  updateDesign(changes: DesignChanges): Promise<StoreDesign>;
  /** Move WordPress's demo post and page to the trash. */
  removeSampleContent(): Promise<{ removed: string[] }>;
}

/** Turn "2026-12-17" into a full datetime; pass full datetimes through. */
export function toDateTime(value: string, label: string): string {
  const v = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  if (Number.isNaN(Date.parse(v))) throw new Error(`Invalid ${label} date: ${value}`);
  return new Date(v).toISOString();
}

/** Error a store API returned; the message is shown to the agent. */
export class StoreApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'StoreApiError';
  }
}

export async function fetchJson(url: string, init: RequestInit, timeoutMs = 20_000): Promise<unknown> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (!res.ok) {
    throw new StoreApiError(`${init.method ?? 'GET'} ${new URL(url).pathname} failed (${res.status}): ${text.slice(0, 300)}`, res.status);
  }
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    throw new StoreApiError(`Store returned non-JSON from ${new URL(url).pathname}: ${text.slice(0, 200)}`);
  }
}
