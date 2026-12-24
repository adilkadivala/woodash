import { Router } from 'express';
import { z } from 'zod/v4';
import { requireAuth } from '../auth/middleware.js';
import { dockerAvailable } from '../stores/docker.js';
import * as stores from '../stores/service.js';
import { StoreApiError } from '../stores/types.js';

const connectSchema = z.discriminatedUnion('platform', [
  z.object({
    platform: z.literal('shopify'),
    name: z.string().max(60).optional(),
    shopDomain: z.string().min(3),
    accessToken: z.string().min(10).optional(),
    clientId: z.string().min(5).optional(),
    clientSecret: z.string().min(5).optional(),
  }),
  z.object({
    platform: z.literal('woocommerce'),
    name: z.string().max(60).optional(),
    url: z.url(),
    username: z.string().min(1),
    appPassword: z.string().min(10),
  }),
]);

function fail(res: import('express').Response, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const status = err instanceof StoreApiError ? 400 : 500;
  res.status(status).json({ error: { code: status === 400 ? 'STORE_ERROR' : 'INTERNAL_ERROR', message } });
}

export function createStoresRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req, res) => {
    const list = await stores.listStores(req.principal!.userId);
    res.json({ stores: list.map(stores.publicStore), docker: await dockerAvailable() });
  });

  /** Create a new WooCommerce shop with Docker. Returns at once; poll GET / for status. */
  router.post('/', async (req, res) => {
    const body = z.object({ name: z.string().min(2).max(60) }).safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Give the shop a name (2-60 characters)' } });
      return;
    }
    try {
      const store = await stores.createWooShop(req.principal!.userId, body.data.name);
      res.status(202).json({ store: stores.publicStore(store) });
    } catch (err) {
      fail(res, err);
    }
  });

  /** Connect an existing Shopify or WooCommerce store. Credentials are checked, then stored encrypted. */
  router.post('/connect', async (req, res) => {
    const body = connectSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: z.prettifyError(body.error) } });
      return;
    }
    try {
      const d = body.data;
      let store;
      if (d.platform === 'shopify') {
        if (d.accessToken) {
          store = await stores.connectShopify(req.principal!.userId, { name: d.name, shopDomain: d.shopDomain, accessToken: d.accessToken });
        } else if (d.clientId && d.clientSecret) {
          store = await stores.connectShopify(req.principal!.userId, { name: d.name, shopDomain: d.shopDomain, clientId: d.clientId, clientSecret: d.clientSecret });
        } else {
          throw new StoreApiError('Give an Admin API access token, or a client ID and secret');
        }
      } else {
        store = await stores.connectWooCommerce(req.principal!.userId, d);
      }
      res.status(201).json({ store: stores.publicStore(store) });
    } catch (err) {
      fail(res, err);
    }
  });

  /** WordPress admin login for a shop this app created (shown once on request). */
  router.get('/:slug/admin-login', async (req, res) => {
    try {
      const store = await stores.findStore(req.principal!.userId, req.params.slug);
      const login = stores.wpAdminLogin(store);
      if (!login) throw new StoreApiError('Only shops created here have a stored admin login');
      res.json({ adminUrl: `${store.url}/wp-admin`, ...login });
    } catch (err) {
      fail(res, err);
    }
  });

  router.delete('/:slug', async (req, res) => {
    try {
      const store = await stores.deleteStore(req.principal!.userId, req.params.slug);
      res.json({ deleted: store.slug });
    } catch (err) {
      fail(res, err);
    }
  });

  return router;
}
