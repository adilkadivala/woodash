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
  type DesignAdapter,
  type DesignChanges,
  type FontChoice,
  type StoreDesign,
} from './types.js';

/** Font stacks; "modern" and "mono" are the fonts bundled with the Twenty Twenty-Five theme. */
const FONT_STACKS: Record<FontChoice, string> = {
  modern: 'var(--wp--preset--font-family--manrope)',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'var(--wp--preset--font-family--fira-code)',
};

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
  readonly design: DesignAdapter = {
    getDesign: () => this.getDesign(),
    updateDesign: (c) => this.updateDesign(c),
    removeSampleContent: () => this.removeSampleContent(),
  };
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

  // ─────────────── Design (block theme global styles + site settings) ───────────────

  /** The theme's user-editable global styles record: where site-wide colours and fonts live. */
  private async globalStylesId(): Promise<string> {
    const [theme] = await this.call('/wp/v2/themes?status=active');
    const href: string | undefined = theme?._links?.['wp:user-global-styles']?.[0]?.href;
    const id = href?.match(/global-styles\/(\d+)/)?.[1];
    if (!id) throw new Error(`The active theme (${theme?.stylesheet ?? 'unknown'}) has no global styles; use a block theme.`);
    return id;
  }

  private async getDesign(): Promise<StoreDesign> {
    const [settings, styles] = await Promise.all([
      this.call('/wp/v2/settings'),
      this.globalStylesId().then((id) => this.call(`/wp/v2/global-styles/${id}`)),
    ]);
    let homepage: StoreDesign['homepage'] = 'latest_posts';
    if (settings.show_on_front === 'page') {
      const [shop] = await this.call('/wp/v2/pages?slug=shop&_fields=id');
      homepage = shop && settings.page_on_front === shop.id ? 'shop' : 'page';
    }
    const palette: { slug: string; color: string }[] = styles.settings?.color?.palette?.theme ?? [];
    const color = (slug: string) => palette.find((p) => p.slug === slug)?.color;
    return {
      title: settings.title,
      tagline: settings.description,
      homepage,
      colors: { background: color('base'), text: color('contrast'), accent: color('accent-3') },
      bodyFont: styles.styles?.typography?.fontFamily,
      headingFont: styles.styles?.elements?.heading?.typography?.fontFamily,
    };
  }

  private async updateDesign(changes: DesignChanges): Promise<StoreDesign> {
    const settings: Record<string, unknown> = {};
    if (changes.title !== undefined) settings.title = changes.title;
    if (changes.tagline !== undefined) settings.description = changes.tagline;
    if (changes.homepage === 'latest_posts') settings.show_on_front = 'posts';
    if (changes.homepage === 'shop') {
      const [shop] = await this.call('/wp/v2/pages?slug=shop&_fields=id');
      if (!shop) throw new Error('This store has no Shop page.');
      Object.assign(settings, { show_on_front: 'page', page_on_front: shop.id });
    }
    if (Object.keys(settings).length) await this.call('/wp/v2/settings', { method: 'POST', body: JSON.stringify(settings) });

    const { colors, bodyFont, headingFont } = changes;
    if (colors || bodyFont || headingFont) {
      const id = await this.globalStylesId();
      const current = await this.call(`/wp/v2/global-styles/${id}`);
      const next = { settings: current.settings ?? {}, styles: current.styles ?? {} };

      if (colors) {
        // Re-colour the theme palette so every block that uses it follows.
        const [theme] = await this.call('/wp/v2/themes?status=active');
        const base = await this.call(`/wp/v2/global-styles/themes/${theme.stylesheet}`);
        const existing: { slug: string; name: string; color: string }[] =
          next.settings.color?.palette?.theme ?? base.settings?.color?.palette?.theme ?? [];
        const overrides: Record<string, string | undefined> = {
          base: colors.background,
          contrast: colors.text,
          'accent-3': colors.accent,
        };
        const palette = existing.map((p) => (overrides[p.slug] ? { ...p, color: overrides[p.slug]! } : p));
        next.settings = { ...next.settings, color: { ...next.settings.color, palette: { theme: palette } } };
        if (colors.accent) {
          // Buttons and links use the accent colour.
          const bg = colors.background ?? palette.find((p) => p.slug === 'base')?.color ?? '#ffffff';
          next.styles.elements = {
            ...next.styles.elements,
            button: { ...next.styles.elements?.button, color: { background: colors.accent, text: bg } },
            link: { ...next.styles.elements?.link, color: { text: colors.accent } },
          };
        }
      }
      if (bodyFont) next.styles.typography = { ...next.styles.typography, fontFamily: FONT_STACKS[bodyFont] };
      if (headingFont) {
        next.styles.elements = {
          ...next.styles.elements,
          heading: { ...next.styles.elements?.heading, typography: { ...next.styles.elements?.heading?.typography, fontFamily: FONT_STACKS[headingFont] } },
        };
      }
      await this.call(`/wp/v2/global-styles/${id}`, { method: 'POST', body: JSON.stringify(next) });
    }
    return this.getDesign();
  }

  private async removeSampleContent(): Promise<{ removed: string[] }> {
    const removed: string[] = [];
    for (const [type, slug] of [['posts', 'hello-world'], ['pages', 'sample-page']] as const) {
      const [item] = await this.call(`/wp/v2/${type}?slug=${slug}&_fields=id`);
      if (!item) continue;
      // Trash, not delete: it can be restored in wp-admin.
      await this.call(`/wp/v2/${type}/${item.id}`, { method: 'DELETE' });
      removed.push(slug);
    }
    return { removed };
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
