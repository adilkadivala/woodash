#!/bin/sh
# Idempotent WooCommerce bootstrap for a shop the agent creates with Docker:
# WordPress core, WooCommerce, cash on delivery, an application password for the
# agent, and one sample product. Runs in a wordpress:cli container against /var/www/html.
# The last line of output is APP_PASSWORD=<password>; the server reads it.
set -eu

# wordpress:cli as uid 33 has HOME=/; WP-CLI then cannot mkdir /.wp-cli/cache.
export HOME="${HOME:-/tmp}"
export WP_CLI_CACHE_DIR="${WP_CLI_CACHE_DIR:-/tmp/.wp-cli/cache}"
mkdir -p "$WP_CLI_CACHE_DIR"

cd /var/www/html

WP="wp --path=/var/www/html"
# wordpress:cli runs as www-data; if we are root, allow it.
if [ "$(id -u)" = "0" ]; then
  WP="$WP --allow-root"
fi

echo "[wp-init] waiting for WordPress files on the volume..."
i=0
while [ "$i" -lt 60 ]; do
  if [ -f /var/www/html/wp-includes/version.php ]; then
    break
  fi
  i=$((i + 1))
  sleep 3
done
if [ ! -f /var/www/html/wp-includes/version.php ]; then
  echo "[wp-init] WordPress core files never appeared on the volume" >&2
  exit 1
fi

echo "[wp-init] waiting for database..."
i=0
while [ "$i" -lt 60 ]; do
  if $WP db check >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 3
done
$WP db check

if ! $WP core is-installed >/dev/null 2>&1; then
  echo "[wp-init] installing WordPress at ${WP_URL}..."
  $WP core install \
    --url="${WP_URL}" \
    --title="${WP_TITLE:-My Shop}" \
    --admin_user="${WP_ADMIN_USER}" \
    --admin_password="${WP_ADMIN_PASSWORD}" \
    --admin_email="${WP_ADMIN_EMAIL}" \
    --skip-email
fi

# Pin Woo: latest 11.x requires WordPress 7.0; this stack uses 6.7.2.
WOO_PLUGIN_VERSION="${WOO_PLUGIN_VERSION:-9.9.5}"
echo "[wp-init] ensuring WooCommerce ${WOO_PLUGIN_VERSION}..."
if ! $WP plugin is-installed woocommerce >/dev/null 2>&1; then
  $WP plugin install woocommerce --version="${WOO_PLUGIN_VERSION}" --activate
fi
if ! $WP plugin is-active woocommerce >/dev/null 2>&1; then
  $WP plugin activate woocommerce
fi

# Create shop pages (cart, checkout, shop, my-account)
$WP wc --user=1 tool run install_pages >/dev/null 2>&1 || true

$WP option update woocommerce_coming_soon "no" >/dev/null
$WP option update woocommerce_store_pages_only "no" >/dev/null 2>&1 || true
$WP option update woocommerce_show_marketplace_suggestions "no" >/dev/null 2>&1 || true
$WP option update woocommerce_allow_tracking "no" >/dev/null 2>&1 || true
$WP option update woocommerce_currency "USD" >/dev/null
$WP option update woocommerce_cod_settings --format=json \
  '{"enabled":"yes","title":"Cash on delivery","description":"Pay with cash upon delivery.","instructions":"Pay with cash.","enable_for_virtual":"yes"}' \
  >/dev/null

$WP rewrite structure "/%postname%/" --hard >/dev/null
$WP rewrite flush --hard >/dev/null

COUNT=$($WP post list --post_type=product --post_status=publish --format=count 2>/dev/null || echo 0)
if [ "$COUNT" = "0" ]; then
  echo "[wp-init] creating sample product..."
  $WP wc --user=1 product create \
    --name="Starter Tee" \
    --regular_price="19.99" \
    --type=simple \
    --status=publish >/dev/null 2>&1 || true
fi

# Application passwords over plain HTTP need WP_ENVIRONMENT_TYPE=local, which the
# server sets through WORDPRESS_CONFIG_EXTRA on the WordPress container.
echo "[wp-init] creating application password for the agent..."
APP_PASSWORD=$($WP user application-password create "${WP_ADMIN_USER}" "shop-agent-$(date +%s)" --porcelain)
echo "[wp-init] store ready"
echo "APP_PASSWORD=${APP_PASSWORD}"
