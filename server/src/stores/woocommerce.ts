import {
  fetchJson,
  toDateTime,
  type NewProduct,
  type OrderAction,
  type OrderQuery,
  type OrderSummary,
  type ProductChanges,
  type ProductSummary,
  type ShopInfo,
  type StoreAdapter,
} from './types.js';

export interface WooCredentials {
  /** WordPress username */
  username: string;
  /** WordPress application password (Users -> Profile -> Application Passwords) */
  appPassword: string;
}

const OPEN_STATUSES = ['pending', 'processing', 'on-hold'];

const ACTION_TO_STATUS: Record<OrderAction, string> = {
  complete: 'completed',
  cancel: 'cancelled',
  hold: 'on-hold',
  mark_paid: 'processing',
};

/**
 * WooCommerce through the WordPress REST API. One application password covers
 * both /wc/v3 (products, orders) and /wp/v2 (pages).
 */
export class WooCommerceAdapter implements StoreAdapter {
  readonly platform = 'woocommerce' as const;
  private readonly apiBase: string;
  private readonly publicHost: string | null;

  constructor(
    private readonly publicUrl: string,
    apiUrl: string,
    private readonly creds: WooCredentials,
  ) {
    this.apiBase = apiUrl.replace(/\/$/, '');
    const pub = new URL(publicUrl);
    // When the server reaches the shop through another host name (Docker), send the
    // public Host so WordPress builds links that work in the browser.
    this.publicHost = new URL(apiUrl).host === pub.host ? null : pub.host;
  }

  private async call(path: string, init: RequestInit = {}): Promise<any> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(`${this.creds.username}:${this.creds.appPassword}`).toString('base64')}`,
    };
    if (this.publicHost) headers.Host = this.publicHost;
    return fetchJson(`${this.apiBase}/wp-json${path}`, { ...init, headers: { ...headers, ...(init.headers as object) } });
  }

  async getShopInfo(): Promise<ShopInfo> {
    const [site, currency, counts] = await Promise.all([
      this.call('/'),
      this.call('/wc/v3/settings/general/woocommerce_currency').catch(() => ({ value: 'USD' })),
      this.call('/wc/v3/reports/orders/totals').catch(() => []),
    ]);
    return {
      name: site.name,
      platform: 'woocommerce',
      url: this.publicUrl,
      adminUrl: `${this.publicUrl.replace(/\/$/, '')}/wp-admin`,
      currency: currency.value,
      description: site.description,
      orderCounts: Object.fromEntries((counts as { slug: string; total: number }[]).map((c) => [c.slug, c.total])),
    };
  }

  async listProducts({ limit = 20, search }: { limit?: number; search?: string }): Promise<ProductSummary[]> {
    const params = new URLSearchParams({ per_page: String(Math.min(limit, 100)), status: 'any' });
    if (search) params.set('search', search);
    const rows = await this.call(`/wc/v3/products?${params}`);
    return rows.map(toProduct);
  }

  async createProduct(input: NewProduct): Promise<ProductSummary> {
    const row = await this.call('/wc/v3/products', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        type: 'simple',
        regular_price: input.price,
        description: input.description ?? '',
        status: input.status === 'draft' ? 'draft' : 'publish',
        ...(input.stock !== undefined ? { manage_stock: true, stock_quantity: input.stock } : {}),
        ...(input.imageUrl ? { images: [{ src: input.imageUrl, alt: input.name }] } : {}),
      }),
    });
    return toProduct(row);
  }

  async updateProduct(id: string, changes: ProductChanges): Promise<ProductSummary> {
    const body: Record<string, unknown> = {};
    if (changes.name !== undefined) body.name = changes.name;
    if (changes.price !== undefined) body.regular_price = changes.price;
    if (changes.description !== undefined) body.description = changes.description;
    if (changes.status !== undefined) body.status = changes.status === 'draft' ? 'draft' : 'publish';
    if (changes.stock !== undefined) Object.assign(body, { manage_stock: true, stock_quantity: changes.stock });
    if (changes.imageUrl !== undefined) body.images = [{ src: changes.imageUrl }];
    const row = await this.call(`/wc/v3/products/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) });
    return toProduct(row);
  }

  async deleteProduct(id: string): Promise<{ deleted: string }> {
    // force=false moves it to the trash, so a mistake can be undone in wp-admin.
    await this.call(`/wc/v3/products/${encodeURIComponent(id)}`, { method: 'DELETE' });
    return { deleted: id };
  }

  async listOrders({ limit = 20, status = 'any', after, before }: OrderQuery): Promise<OrderSummary[]> {
    const params = new URLSearchParams({ per_page: String(Math.min(limit, 100)) });
    const statuses =
      status === 'open' ? OPEN_STATUSES : status === 'completed' ? ['completed'] : status === 'cancelled' ? ['cancelled', 'refunded', 'failed'] : ['any'];
    for (const s of statuses) params.append('status[]', s);
    if (after) params.set('after', toDateTime(after, 'after'));
    if (before) params.set('before', toDateTime(before, 'before'));
    const rows = await this.call(`/wc/v3/orders?${params}`);
    return rows.map(toOrder);
  }

  async getOrder(id: string) {
    const row = await this.call(`/wc/v3/orders/${encodeURIComponent(id)}`);
    return {
      ...toOrder(row),
      paymentMethod: row.payment_method_title,
      shippingAddress: row.shipping,
      customerNote: row.customer_note,
    };
  }

  async updateOrder(id: string, action: OrderAction): Promise<OrderSummary> {
    const row = await this.call(`/wc/v3/orders/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ status: ACTION_TO_STATUS[action] }),
    });
    return toOrder(row);
  }

  async createPage({ title, body }: { title: string; body: string }) {
    const page = await this.call('/wp/v2/pages', {
      method: 'POST',
      body: JSON.stringify({ title, content: body, status: 'publish' }),
    });
    return { id: String(page.id), title, url: page.link ?? null };
  }
}

function toProduct(p: any): ProductSummary {
  return {
    id: String(p.id),
    name: p.name,
    price: p.regular_price || p.price || null,
    status: p.status === 'publish' ? 'active' : p.status,
    stock: p.manage_stock ? p.stock_quantity : null,
    url: p.permalink ?? null,
  };
}

function toOrder(o: any): OrderSummary {
  const name = [o.billing?.first_name, o.billing?.last_name].filter(Boolean).join(' ');
  return {
    id: String(o.id),
    number: String(o.number ?? o.id),
    status: o.status,
    total: o.total,
    currency: o.currency,
    createdAt: o.date_created_gmt ? `${o.date_created_gmt}Z` : o.date_created,
    customer: name || o.billing?.email || null,
    items: (o.line_items ?? []).map((li: any) => ({ name: li.name, quantity: li.quantity })),
  };
}
