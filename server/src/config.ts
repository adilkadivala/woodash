import { z } from 'zod/v4';
import dotenv from 'dotenv';

dotenv.config();

/** Parse env booleans correctly (`"false"` must not become true). */
function envBool(defaultValue: boolean) {
  return z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined) return defaultValue;
      if (typeof v === 'boolean') return v;
      const s = v.trim().toLowerCase();
      if (['true', '1', 'yes'].includes(s)) return true;
      if (['false', '0', 'no', ''].includes(s)) return false;
      return defaultValue;
    });
}

const configSchema = z.object({
  PORT: z.coerce.number().default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string(),

  // AES-256-GCM key for store credentials (64 hex chars)
  CREDENTIAL_ENC_KEY: z.string().min(64).default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),

  // Claude. The SDK reads ANTHROPIC_API_KEY (or an `ant auth login` profile) itself.
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),
  AGENT_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),

  // Account seeded on first boot
  BOOTSTRAP_ADMIN_EMAIL: z.string().email().default('admin@shopagent.local'),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(8).default('admin12345678'),

  COOKIE_SECURE: envBool(false),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),

  // Shopify Admin GraphQL API version
  SHOPIFY_API_VERSION: z.string().default('2026-10'),

  // WooCommerce shops created on this machine with Docker
  DOCKER_SOCKET: z.string().default('/var/run/docker.sock'),
  /** Host the browser uses to open a created shop (http://<host>:<port>) */
  SHOP_PUBLIC_HOST: z.string().default('localhost'),
  /** Host the server uses to call a created shop. Set to host.docker.internal when the server runs in Docker. */
  SHOP_API_HOST: z.string().default('localhost'),
  SHOP_PORT_START: z.coerce.number().default(8101),
  MAX_CREATED_SHOPS: z.coerce.number().default(5),
  WORDPRESS_IMAGE: z.string().default('wordpress:6.7.2-php8.2-apache'),
  WORDPRESS_CLI_IMAGE: z.string().default('wordpress:cli-2.11'),
  MARIADB_IMAGE: z.string().default('mariadb:11.4'),
  WOO_PLUGIN_VERSION: z.string().default('9.9.5'),
});

export type Config = z.infer<typeof configSchema>;

function loadConfig(): Config {
  // Treat `KEY=` (empty) in .env as unset, so the default applies instead of failing validation.
  const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
  const result = configSchema.safeParse(env);
  if (!result.success) {
    console.error('Invalid environment configuration:');
    console.error(z.prettifyError(result.error));
    process.exit(1);
  }
  if (result.data.NODE_ENV === 'production') {
    const defaults = configSchema.parse({ DATABASE_URL: 'x' });
    const insecure = (['CREDENTIAL_ENC_KEY', 'BOOTSTRAP_ADMIN_PASSWORD'] as const).filter(
      (k) => result.data[k] === defaults[k],
    );
    if (insecure.length) {
      console.error(`Refusing to start in production with default values for: ${insecure.join(', ')}`);
      process.exit(1);
    }
  }
  return result.data;
}

export const config = loadConfig();
