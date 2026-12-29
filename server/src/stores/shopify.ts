import { config } from '../config.js';
import {
  fetchJson,
  StoreApiError,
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

/**
 * Either an Admin API access token (shpat_…), or the client ID and secret of an
 * app from the Shopify Dev Dashboard installed on the store (client credentials grant).
 */
export type ShopifyCredentials =
  | { accessToken: string }
  | { clientId: string; clientSecret: string };

const PRODUCT_FIELDS = `id title status handle onlineStoreUrl
  variants(first: 1) { nodes { id price inventoryQuantity inventoryItem { id tracked } } }`;

const ORDER_FIELDS = `id name createdAt cancelledAt closed displayFinancialStatus displayFulfillmentStatus
  totalPriceSet { shopMoney { amount currencyCode } }
  customer { displayName email }
  lineItems(first: 50) { nodes { title quantity } }`;

/** Normalise "123" or a GID into a GID of the given type. */
function gid(type: string, id: string): string {
  return id.startsWith('gid://') ? id : `gid://shopify/${type}/${id.replace(/^#/, '')}`;
}

/** Shopify Admin GraphQL API. */
export class ShopifyAdapter implements StoreAdapter {
  readonly platform = 'shopify' as const;
  private readonly domain: string;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(shopUrl: string, private readonly creds: ShopifyCredentials) {
    this.domain = normaliseShopDomain(shopUrl);
  }

  private async accessToken(): Promise<string> {
    if ('accessToken' in this.creds) return this.creds.accessToken;
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.creds.clientId,
      client_secret: this.creds.clientSecret,
    });
    const data = (await fetchJson(`https://${this.domain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })) as { access_token: string; expires_in?: number };
    this.token = { value: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
    return data.access_token;
  }

  private async gql<T = any>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = (await fetchJson(`https://${this.domain}/admin/api/${config.SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': await this.accessToken() },
      body: JSON.stringify({ query, variables }),
    })) as { data?: T; errors?: { message: string }[] };
    if (res.errors?.length) throw new StoreApiError(`Shopify: ${res.errors.map((e) => e.message).join('; ')}`);
    return res.data as T;
  }

  /** Throw if a mutation returned userErrors. */
  private check(payload: { userErrors?: { message: string; field?: string[] }[] } | undefined, what: string) {
    const errs = payload?.userErrors ?? [];
    if (errs.length) throw new StoreApiError(`${what}: ${errs.map((e) => (e.field ? `${e.field.join('.')}: ` : '') + e.message).join('; ')}`);
  }

  async getShopInfo(): Promise<ShopInfo> {
    const { shop } = await this.gql(`{ shop { name email currencyCode myshopifyDomain primaryDomain { url } plan { displayName } } }`);
    return {
      name: shop.name,
      platform: 'shopify',
      url: shop.primaryDomain?.url ?? `https://${shop.myshopifyDomain}`,
      adminUrl: `https://admin.shopify.com/store/${shop.myshopifyDomain.replace('.myshopify.com', '')}`,
      currency: shop.currencyCode,
      plan: shop.plan?.displayName,
    };
  }

  async listProducts({ limit = 20, search }: { limit?: number; search?: string }): Promise<ProductSummary[]> {
    const { products } = await this.gql(
      `query($n: Int!, $q: String) { products(first: $n, query: $q, sortKey: UPDATED_AT, reverse: true) { nodes { ${PRODUCT_FIELDS} } } }`,
      { n: Math.min(limit, 100), q: search ? `title:*${search}*` : null },
    );
    return products.nodes.map(toProduct);
  }

  async createProduct(input: NewProduct): Promise<ProductSummary> {
    const { productCreate } = await this.gql(
      `mutation($p: ProductCreateInput!, $m: [CreateMediaInput!]) { productCreate(product: $p, media: $m) { product { ${PRODUCT_FIELDS} } userErrors { field message } } }`,
      {
        p: {
          title: input.name,
          descriptionHtml: input.description ?? '',
          status: input.status === 'draft' ? 'DRAFT' : 'ACTIVE',
        },
        m: input.imageUrl ? [{ originalSource: input.imageUrl, mediaContentType: 'IMAGE', alt: input.name }] : [],
      },
    );
    this.check(productCreate, 'productCreate');
    const product = productCreate.product;
    // A new product has one default variant; price and stock live there.
    await this.updateVariant(product, { price: input.price, stock: input.stock });
    if (input.status !== 'draft') await this.publishToOnlineStore(product.id).catch(() => undefined);
    return this.fetchProduct(product.id);
  }

  async updateProduct(id: string, changes: ProductChanges): Promise<ProductSummary> {
    const productId = gid('Product', id);
    const p: Record<string, unknown> = { id: productId };
    if (changes.name !== undefined) p.title = changes.name;
    if (changes.description !== undefined) p.descriptionHtml = changes.description;
    if (changes.status !== undefined) p.status = changes.status === 'draft' ? 'DRAFT' : 'ACTIVE';
    const media = changes.imageUrl ? [{ originalSource: changes.imageUrl, mediaContentType: 'IMAGE' }] : [];
    if (Object.keys(p).length > 1 || media.length) {
      const { productUpdate } = await this.gql(
        `mutation($p: ProductUpdateInput!, $m: [CreateMediaInput!]) { productUpdate(product: $p, media: $m) { product { id } userErrors { field message } } }`,
        { p, m: media },
      );
      this.check(productUpdate, 'productUpdate');
    }
    if (changes.price !== undefined || changes.stock !== undefined) {
      const { product } = await this.gql(`query($id: ID!) { product(id: $id) { ${PRODUCT_FIELDS} } }`, { id: productId });
      if (!product) throw new StoreApiError(`Product ${id} not found`);
      await this.updateVariant(product, { price: changes.price, stock: changes.stock });
    }
    return this.fetchProduct(productId);
  }

  async deleteProduct(id: string): Promise<{ deleted: string }> {
    const { productDelete } = await this.gql(
      `mutation($id: ID!) { productDelete(input: { id: $id }) { deletedProductId userErrors { field message } } }`,
      { id: gid('Product', id) },
    );
    this.check(productDelete, 'productDelete');
    return { deleted: productDelete.deletedProductId };
  }

  async listOrders({ limit = 20, status = 'any', after, before }: OrderQuery): Promise<OrderSummary[]> {
    const terms: string[] = [];
    if (status === 'open') terms.push('status:open');
    if (status === 'completed') terms.push('status:closed');
    if (status === 'cancelled') terms.push('status:cancelled');
    if (after) terms.push(`created_at:>='${toDateTime(after, 'after')}'`);
    if (before) terms.push(`created_at:<'${toDateTime(before, 'before')}'`);
    const { orders } = await this.gql(
      `query($n: Int!, $q: String) { orders(first: $n, query: $q, sortKey: CREATED_AT, reverse: true) { nodes { ${ORDER_FIELDS} } } }`,
      { n: Math.min(limit, 100), q: terms.join(' ') || null },
    );
    return orders.nodes.map(toOrder);
  }

  async getOrder(id: string) {
    const { order } = await this.gql(
      `query($id: ID!) { order(id: $id) { ${ORDER_FIELDS} note shippingAddress { name address1 city country zip } } }`,
      { id: gid('Order', id) },
    );
    if (!order) throw new StoreApiError(`Order ${id} not found`);
    return { ...toOrder(order), note: order.note, shippingAddress: order.shippingAddress };
  }

  async updateOrder(id: string, action: OrderAction): Promise<OrderSummary> {
    const orderId = gid('Order', id);
    if (action === 'mark_paid') {
      const { orderMarkAsPaid } = await this.gql(
        `mutation($id: ID!) { orderMarkAsPaid(input: { id: $id }) { userErrors { field message } } }`,
        { id: orderId },
      );
      this.check(orderMarkAsPaid, 'orderMarkAsPaid');
    } else if (action === 'cancel') {
      const { orderCancel } = await this.gql(
        `mutation($id: ID!) { orderCancel(orderId: $id, reason: OTHER, refund: false, restock: true, notifyCustomer: false) {
           orderCancelUserErrors { field message } } }`,
        { id: orderId },
      );
      this.check({ userErrors: orderCancel?.orderCancelUserErrors }, 'orderCancel');
    } else {
      // complete = fulfil every open fulfillment order; hold = put them on hold.
      const { order } = await this.gql(
        `query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 10) { nodes { id status } } } }`,
        { id: orderId },
      );
      if (!order) throw new StoreApiError(`Order ${id} not found`);
      const open = order.fulfillmentOrders.nodes.filter((f: any) => ['OPEN', 'IN_PROGRESS', 'SCHEDULED', 'ON_HOLD'].includes(f.status));
      if (!open.length) throw new StoreApiError(`Order ${id} has nothing left to fulfil`);
      if (action === 'complete') {
        const { fulfillmentCreate } = await this.gql(
          `mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { fulfillment { id status } userErrors { field message } } }`,
          { f: { lineItemsByFulfillmentOrder: open.map((f: any) => ({ fulfillmentOrderId: f.id })), notifyCustomer: false } },
        );
        this.check(fulfillmentCreate, 'fulfillmentCreate');
      } else {
        for (const f of open.filter((x: any) => x.status !== 'ON_HOLD')) {
          const { fulfillmentOrderHold } = await this.gql(
            `mutation($id: ID!) { fulfillmentOrderHold(id: $id, fulfillmentHold: { reason: OTHER, reasonNotes: "Held by agent" }) {
               userErrors { field message } } }`,
            { id: f.id },
          );
          this.check(fulfillmentOrderHold, 'fulfillmentOrderHold');
        }
      }
    }
    return this.getOrder(orderId);
  }

  async createPage({ title, body }: { title: string; body: string }) {
    const { pageCreate } = await this.gql(
      `mutation($p: PageCreateInput!) { pageCreate(page: $p) { page { id title handle } userErrors { field message } } }`,
      { p: { title, body, isPublished: true } },
    );
    this.check(pageCreate, 'pageCreate');
    const info = await this.getShopInfo().catch(() => null);
    const page = pageCreate.page;
    return { id: page.id, title: page.title, url: info ? `${info.url.replace(/\/$/, '')}/pages/${page.handle}` : null };
  }

  private async fetchProduct(id: string): Promise<ProductSummary> {
    const { product } = await this.gql(`query($id: ID!) { product(id: $id) { ${PRODUCT_FIELDS} } }`, { id });
    return toProduct(product);
  }

  private async updateVariant(product: any, { price, stock }: { price?: string; stock?: number }) {
    const variant = product.variants.nodes[0];
    if (!variant) return;
    if (price !== undefined || stock !== undefined) {
      const v: Record<string, unknown> = { id: variant.id };
      if (price !== undefined) v.price = price;
      if (stock !== undefined) v.inventoryItem = { tracked: true };
      const { productVariantsBulkUpdate } = await this.gql(
        `mutation($pid: ID!, $v: [ProductVariantsBulkInput!]!) { productVariantsBulkUpdate(productId: $pid, variants: $v) {
           userErrors { field message } } }`,
        { pid: product.id, v: [v] },
      );
      this.check(productVariantsBulkUpdate, 'productVariantsBulkUpdate');
    }
    if (stock !== undefined) {
      const { locations } = await this.gql(`{ locations(first: 1) { nodes { id } } }`);
      const locationId = locations.nodes[0]?.id;
      if (!locationId) throw new StoreApiError('Shop has no location to hold stock');
      const { inventorySetQuantities } = await this.gql(
        `mutation($i: InventorySetQuantitiesInput!) { inventorySetQuantities(input: $i) { userErrors { field message } } }`,
        {
          i: {
            name: 'available',
            reason: 'correction',
            ignoreCompareQuantity: true,
            quantities: [{ inventoryItemId: variant.inventoryItem.id, locationId, quantity: stock }],
          },
        },
      );
      this.check(inventorySetQuantities, 'inventorySetQuantities');
    }
  }

  /** Make an active product visible on the Online Store sales channel. */
  private async publishToOnlineStore(productId: string) {
    const { publications } = await this.gql(`{ publications(first: 20) { nodes { id name } } }`);
    const online = publications.nodes.find((p: any) => p.name === 'Online Store');
    if (!online) return;
    const { publishablePublish } = await this.gql(
      `mutation($id: ID!, $pub: ID!) { publishablePublish(id: $id, input: { publicationId: $pub }) { userErrors { field message } } }`,
      { id: productId, pub: online.id },
    );
    this.check(publishablePublish, 'publishablePublish');
  }
}

/** Accept "acme", "acme.myshopify.com" or "https://acme.myshopify.com/admin". */
export function normaliseShopDomain(input: string): string {
  let host = input.trim().toLowerCase();
  host = host.replace(/^https?:\/\//, '').split('/')[0];
  if (host.startsWith('admin.shopify.com')) {
    throw new StoreApiError('Use the store domain (acme.myshopify.com), not the admin.shopify.com URL');
  }
  if (!host.includes('.')) host = `${host}.myshopify.com`;
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host)) {
    throw new StoreApiError(`"${input}" is not a myshopify.com domain`);
  }
  return host;
}

function toProduct(p: any): ProductSummary {
  const v = p.variants?.nodes?.[0];
  return {
    id: p.id.split('/').pop(),
    name: p.title,
    price: v?.price ?? null,
    status: String(p.status).toLowerCase(),
    stock: v?.inventoryItem?.tracked ? v.inventoryQuantity : null,
    url: p.onlineStoreUrl ?? null,
  };
}

function toOrder(o: any): OrderSummary {
  const status = o.cancelledAt
    ? 'cancelled'
    : `${String(o.displayFinancialStatus).toLowerCase()} / ${String(o.displayFulfillmentStatus).toLowerCase()}${o.closed ? ' / closed' : ''}`;
  return {
    id: o.id.split('/').pop(),
    number: o.name,
    status,
    total: o.totalPriceSet.shopMoney.amount,
    currency: o.totalPriceSet.shopMoney.currencyCode,
    createdAt: o.createdAt,
    customer: o.customer?.displayName ?? o.customer?.email ?? null,
    items: o.lineItems.nodes.map((li: any) => ({ name: li.title, quantity: li.quantity })),
  };
}
