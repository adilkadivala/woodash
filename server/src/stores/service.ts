import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { config } from '../config.js';
import { prisma } from '../db/client.js';
import type { Store } from '../generated/prisma/client.js';
import { decryptCredential, encryptCredential } from '../security/crypto.js';
import * as dockerApi from './docker.js';
import { normaliseShopDomain, ShopifyAdapter, type ShopifyCredentials } from './shopify.js';
import { StoreApiError, type StoreAdapter } from './types.js';
import { WooCommerceAdapter, type WooCredentials } from './woocommerce.js';

const INIT_SCRIPT = new URL('../../assets/init-woo.sh', import.meta.url);

/** Shop creations in progress, so callers (the agent) can wait for one. */
const creating = new Map<string, Promise<Store>>();

export function publicStore(s: Store) {
  return {
    id: s.id,
    slug: s.slug,
    name: s.name,
    platform: s.platform,
    origin: s.origin,
    status: s.status,
    lastError: s.lastError,
    url: s.url,
    adminUrl: s.platform === 'woocommerce' ? `${s.url.replace(/\/$/, '')}/wp-admin` : null,
    createdAt: s.createdAt,
  };
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'shop'
  );
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    if (!(await prisma.store.findUnique({ where: { slug } }))) return slug;
  }
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

export async function listStores(userId: string): Promise<Store[]> {
  return prisma.store.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
}

/** Find a store by slug, id or (case-insensitive) name, owned by this user. */
export async function findStore(userId: string, ref: string): Promise<Store> {
  const stores = await listStores(userId);
  const r = ref.trim().toLowerCase();
  const store = stores.find((s) => s.slug === r || s.id === ref || s.name.toLowerCase() === r);
  if (!store) {
    const known = stores.map((s) => s.slug).join(', ') || 'none';
    throw new StoreApiError(`No store "${ref}". Known stores: ${known}`);
  }
  return store;
}

export async function getAdapter(userId: string, ref: string): Promise<{ store: Store; adapter: StoreAdapter }> {
  let store = await findStore(userId, ref);
  if (store.status === 'creating') {
    const pending = creating.get(store.id);
    if (pending) store = await pending;
  }
  if (store.status !== 'ready' || !store.credentialsEnc) {
    throw new StoreApiError(`Store "${store.slug}" is ${store.status}${store.lastError ? `: ${store.lastError}` : ''}`);
  }
  const creds = JSON.parse(decryptCredential(store.credentialsEnc));
  const adapter =
    store.platform === 'shopify'
      ? new ShopifyAdapter(store.url, creds as ShopifyCredentials)
      : new WooCommerceAdapter(store.url, apiUrlOf(store), creds as WooCredentials);
  return { store, adapter };
}

/** Created shops are reached through SHOP_API_HOST, which differs between running in Docker and not. */
function apiUrlOf(store: Store): string {
  return store.origin === 'created' && store.port ? `http://${config.SHOP_API_HOST}:${store.port}` : store.apiUrl;
}

// ─────────────── Connect an existing store ───────────────

export async function connectShopify(
  userId: string,
  input: { name?: string; shopDomain: string } & ({ accessToken: string } | { clientId: string; clientSecret: string }),
): Promise<Store> {
  const domain = normaliseShopDomain(input.shopDomain);
  const creds: ShopifyCredentials =
    'accessToken' in input ? { accessToken: input.accessToken.trim() } : { clientId: input.clientId.trim(), clientSecret: input.clientSecret.trim() };
  // Prove the credentials work before saving them.
  const info = await new ShopifyAdapter(domain, creds).getShopInfo();
  const name = input.name?.trim() || info.name;
  return prisma.store.create({
    data: {
      userId,
      slug: await uniqueSlug(name),
      name,
      platform: 'shopify',
      origin: 'connected',
      status: 'ready',
      url: `https://${domain}`,
      apiUrl: `https://${domain}`,
      credentialsEnc: encryptCredential(JSON.stringify(creds)),
    },
  });
}

export async function connectWooCommerce(
  userId: string,
  input: { name?: string; url: string; username: string; appPassword: string },
): Promise<Store> {
  const url = new URL(input.url.trim()).origin;
  const creds: WooCredentials = { username: input.username.trim(), appPassword: input.appPassword.replace(/\s+/g, '') };
  const info = await new WooCommerceAdapter(url, url, creds).getShopInfo();
  await new WooCommerceAdapter(url, url, creds).listProducts({ limit: 1 }); // needs WooCommerce + rights
  const name = input.name?.trim() || info.name;
  return prisma.store.create({
    data: {
      userId,
      slug: await uniqueSlug(name),
      name,
      platform: 'woocommerce',
      origin: 'connected',
      status: 'ready',
      url,
      apiUrl: url,
      credentialsEnc: encryptCredential(JSON.stringify(creds)),
    },
  });
}

// ─────────────── Create a WooCommerce shop with Docker ───────────────

function names(slug: string) {
  const p = `shopagent-${slug}`;
  return { network: p, db: `${p}-db`, wp: `${p}-wp`, init: `${p}-init`, dbVol: `${p}-dbdata`, wpVol: `${p}-wpdata` };
}

async function nextPort(): Promise<number> {
  const used = new Set((await prisma.store.findMany({ where: { port: { not: null } }, select: { port: true } })).map((s) => s.port));
  let port = config.SHOP_PORT_START;
  while (used.has(port)) port++;
  return port;
}

/**
 * Start creating a WooCommerce shop: MariaDB + WordPress containers, then a
 * WP-CLI container that installs WooCommerce and makes an application password.
 * Returns at once with status 'creating'; use waitForStore to wait.
 */
export async function createWooShop(userId: string, name: string): Promise<Store> {
  if (!(await dockerAvailable())) {
    throw new StoreApiError(`Docker is not reachable at ${config.DOCKER_SOCKET}. Start Docker, or connect an existing store instead.`);
  }
  const count = await prisma.store.count({ where: { origin: 'created', status: { not: 'failed' } } });
  if (count >= config.MAX_CREATED_SHOPS) {
    throw new StoreApiError(`This machine already runs ${count} shops (MAX_CREATED_SHOPS=${config.MAX_CREATED_SHOPS}). Delete one first.`);
  }
  const port = await nextPort();
  const slug = await uniqueSlug(name);
  const store = await prisma.store.create({
    data: {
      userId,
      slug,
      name: name.trim(),
      platform: 'woocommerce',
      origin: 'created',
      status: 'creating',
      port,
      url: `http://${config.SHOP_PUBLIC_HOST}:${port}`,
      apiUrl: `http://${config.SHOP_API_HOST}:${port}`,
    },
  });

  const job = provision(store).then(
    (creds) =>
      prisma.store.update({
        where: { id: store.id },
        data: { status: 'ready', lastError: null, credentialsEnc: encryptCredential(JSON.stringify(creds)) },
      }),
    (err: Error) => {
      console.error(`[shops] ${slug} failed:`, err);
      return prisma.store.update({ where: { id: store.id }, data: { status: 'failed', lastError: err.message.slice(0, 500) } });
    },
  );
  creating.set(store.id, job);
  job.finally(() => creating.delete(store.id));
  return store;
}

const dockerAvailable = dockerApi.dockerAvailable;

async function provision(store: Store): Promise<WooCredentials> {
  const n = names(store.slug);
  const dbPassword = crypto.randomBytes(18).toString('base64url');
  const adminPassword = crypto.randomBytes(12).toString('base64url');
  const labels = { 'shop-agent.store': store.slug };

  console.log(`[shops] ${store.slug}: pulling images`);
  await Promise.all([config.MARIADB_IMAGE, config.WORDPRESS_IMAGE, config.WORDPRESS_CLI_IMAGE].map(dockerApi.ensureImage));
  await dockerApi.createNetwork(n.network);

  const dbEnv = { MYSQL_DATABASE: 'wordpress', MYSQL_USER: 'wordpress', MYSQL_PASSWORD: dbPassword, MYSQL_RANDOM_ROOT_PASSWORD: '1' };
  const wpDbEnv = { WORDPRESS_DB_HOST: 'db', WORDPRESS_DB_USER: 'wordpress', WORDPRESS_DB_PASSWORD: dbPassword, WORDPRESS_DB_NAME: 'wordpress' };

  console.log(`[shops] ${store.slug}: starting database and WordPress on port ${store.port}`);
  await dockerApi.runContainer({
    name: n.db, image: config.MARIADB_IMAGE, env: dbEnv, network: n.network, aliases: ['db'],
    volumes: { [n.dbVol]: '/var/lib/mysql' }, labels, restart: true,
  });
  await dockerApi.runContainer({
    name: n.wp, image: config.WORDPRESS_IMAGE, network: n.network, aliases: ['wordpress'],
    env: {
      ...wpDbEnv,
      WORDPRESS_CONFIG_EXTRA: `define('WP_HOME', '${store.url}'); define('WP_SITEURL', '${store.url}'); define('WP_ENVIRONMENT_TYPE', 'local');`,
    },
    volumes: { [n.wpVol]: '/var/www/html' }, ports: { 80: store.port! }, labels, restart: true,
  });

  console.log(`[shops] ${store.slug}: installing WooCommerce`);
  const script = await readFile(INIT_SCRIPT, 'utf8');
  await dockerApi.removeContainer(n.init);
  const initId = await dockerApi.runContainer({
    name: n.init, image: config.WORDPRESS_CLI_IMAGE, network: n.network, user: '33:33',
    cmd: ['sh', '-c', script],
    volumes: { [n.wpVol]: '/var/www/html' }, labels,
    env: {
      ...wpDbEnv,
      WP_URL: store.url,
      WP_TITLE: store.name,
      WP_ADMIN_USER: 'admin',
      WP_ADMIN_PASSWORD: adminPassword,
      WP_ADMIN_EMAIL: 'admin@shop.local',
      WOO_PLUGIN_VERSION: config.WOO_PLUGIN_VERSION,
      HOME: '/tmp',
    },
  });
  const { code, output } = await dockerApi.waitForExit(initId);
  await dockerApi.removeContainer(initId);
  const appPassword = /APP_PASSWORD=(\S+)/.exec(output)?.[1];
  if (code !== 0 || !appPassword) {
    throw new Error(`WooCommerce setup failed (exit ${code}): ${output.trim().split('\n').slice(-5).join(' | ')}`);
  }
  console.log(`[shops] ${store.slug}: ready at ${store.url}`);
  return { username: 'admin', appPassword, adminPassword } as WooCredentials & { adminPassword: string };
}

/** Wait until a shop that is being created is ready or failed (or the timeout passes). */
export async function waitForStore(storeId: string, timeoutMs: number): Promise<Store> {
  const job = creating.get(storeId);
  if (job) {
    await Promise.race([job, new Promise((r) => setTimeout(r, timeoutMs))]);
  }
  return prisma.store.findUniqueOrThrow({ where: { id: storeId } });
}

/** Remove a store. Created shops lose their containers and data; connected stores are only forgotten. */
export async function deleteStore(userId: string, ref: string): Promise<Store> {
  const store = await findStore(userId, ref);
  if (store.origin === 'created') {
    const n = names(store.slug);
    for (const c of [n.init, n.wp, n.db]) await dockerApi.removeContainer(c);
    for (const v of [n.wpVol, n.dbVol]) await dockerApi.removeVolume(v);
    await dockerApi.removeNetwork(n.network);
  }
  await prisma.store.delete({ where: { id: store.id } });
  return store;
}

/** WordPress admin login of a created shop (never given to the model). */
export function wpAdminLogin(store: Store): { username: string; password: string } | null {
  if (store.origin !== 'created' || !store.credentialsEnc) return null;
  const c = JSON.parse(decryptCredential(store.credentialsEnc));
  return c.adminPassword ? { username: c.username, password: c.adminPassword } : null;
}

/** Shops left in 'creating' by a server restart can never finish. */
export async function failInterruptedCreations(): Promise<void> {
  await prisma.store.updateMany({
    where: { status: 'creating' },
    data: { status: 'failed', lastError: 'Server restarted while the shop was being created. Delete it and create it again.' },
  });
}
