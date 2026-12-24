"use client"

import { useState } from "react"
import Link from "next/link"
import { useStores, getAdminLogin, type ConnectInput } from "@/hooks/use-stores"
import { StoreStatusBadge } from "@/components/shared/status-badge"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { RelativeTime } from "@/components/shared/relative-time"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { BotIcon, ExternalLinkIcon, KeyRoundIcon, LinkIcon, PlusIcon, StoreIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import type { Platform, Store } from "@/types/api"

const PLATFORM_LABEL: Record<Platform, string> = { shopify: "Shopify", woocommerce: "WooCommerce" }

export default function StoresPage() {
  const { stores, docker, isLoading, createShop, isCreating, connectStore, isConnecting, deleteStore } = useStores()
  const [createOpen, setCreateOpen] = useState(false)
  const [connectOpen, setConnectOpen] = useState(false)
  const [deleting, setDeleting] = useState<Store | null>(null)

  return (
    <div className="flex flex-col gap-6 px-4 lg:px-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Your stores</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Create a WooCommerce shop on this machine, or connect a Shopify or WooCommerce store you already have. Then ask
            the agent to run it.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={() => setConnectOpen(true)}>
            <LinkIcon className="size-3.5" />
            Connect store
          </Button>
          <Button size="sm" className="gap-1.5 text-xs" onClick={() => setCreateOpen(true)} disabled={!docker}>
            <PlusIcon className="size-3.5" />
            New WooCommerce shop
          </Button>
        </div>
      </div>

      {!isLoading && !docker && (
        <Card className="border-amber-500/30 bg-amber-500/5 shadow-2xs">
          <CardHeader className="py-3">
            <CardTitle className="text-sm">Docker is not reachable</CardTitle>
            <CardDescription className="text-xs">
              New WooCommerce shops run in Docker on this machine. Start Docker (and give the server access to{" "}
              <code>/var/run/docker.sock</code>) to create one. Connecting existing stores still works.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {stores.length === 0 && !isLoading ? (
        <Card className="shadow-2xs">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <StoreIcon className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">No stores yet</p>
            <p className="max-w-md text-xs text-muted-foreground">
              Click <b>New WooCommerce shop</b>, or ask the agent: <i>“Create a WooCommerce shop called Acme Coffee and add
              three coffee products.”</i>
            </p>
            <Link href="/chat" className="text-xs font-medium text-primary hover:underline">
              Open the agent →
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {stores.map((store) => (
            <StoreCard key={store.id} store={store} onDelete={() => setDeleting(store)} />
          ))}
        </div>
      )}

      <CreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        busy={isCreating}
        onSubmit={async (name) => {
          await createShop(name)
          setCreateOpen(false)
        }}
      />
      <ConnectDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        busy={isConnecting}
        onSubmit={async (input) => {
          await connectStore(input)
          setConnectOpen(false)
        }}
      />
      <ConfirmDialog
        isOpen={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) void deleteStore(deleting.slug)
          setDeleting(null)
        }}
        title={`Remove ${deleting?.name ?? "store"}?`}
        description={
          deleting?.origin === "created"
            ? "This stops the shop's containers and deletes its data (products, orders, database). It cannot be undone."
            : "This only disconnects the store and deletes the saved credentials. Nothing changes in the store itself."
        }
        confirmText={deleting?.origin === "created" ? "Delete shop and data" : "Disconnect"}
      />
    </div>
  )
}

function StoreCard({ store, onDelete }: { store: Store; onDelete: () => void }) {
  const showLogin = async () => {
    try {
      const login = await getAdminLogin(store.slug)
      toast.info(`WordPress admin: ${login.username} / ${login.password}`, { duration: 20000 })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load the login")
    }
  }

  return (
    <Card className="shadow-2xs">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="truncate text-sm font-semibold">{store.name}</CardTitle>
            <CardDescription className="mt-0.5 font-mono text-[11px]">{store.slug}</CardDescription>
          </div>
          <StoreStatusBadge status={store.status} error={store.lastError} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <span
            className={cn(
              "rounded px-1.5 py-0.5 font-medium",
              store.platform === "shopify" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-violet-500/10 text-violet-700 dark:text-violet-400"
            )}
          >
            {PLATFORM_LABEL[store.platform]}
          </span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
            {store.origin === "created" ? "Created here" : "Connected"}
          </span>
          <span className="text-muted-foreground">
            · <RelativeTime date={store.createdAt} />
          </span>
        </div>

        {store.status === "creating" && (
          <p className="text-muted-foreground">Installing WordPress and WooCommerce. This takes 1-4 minutes.</p>
        )}
        {store.status === "failed" && store.lastError && (
          <p className="line-clamp-3 text-rose-600 dark:text-rose-400" title={store.lastError}>
            {store.lastError}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <a href={store.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            Storefront <ExternalLinkIcon className="size-3" />
          </a>
          {store.adminUrl && store.status === "ready" && (
            <a href={store.adminUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-primary hover:underline">
              WP admin <ExternalLinkIcon className="size-3" />
            </a>
          )}
          <div className="ml-auto flex gap-1">
            {store.origin === "created" && store.status === "ready" && (
              <Button variant="ghost" size="icon-xs" title="Show WordPress admin login" onClick={showLogin}>
                <KeyRoundIcon className="size-3.5" />
              </Button>
            )}
            {store.status === "ready" && (
              <Link href="/chat" title="Ask the agent" className="inline-flex size-6 items-center justify-center rounded-md hover:bg-muted">
                <BotIcon className="size-3.5" />
              </Link>
            )}
            {store.status !== "creating" && (
              <Button variant="ghost" size="icon-xs" title="Remove" className="text-rose-600" onClick={onDelete}>
                <Trash2Icon className="size-3.5" />
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function CreateDialog({
  open,
  onOpenChange,
  busy,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  busy: boolean
  onSubmit: (name: string) => Promise<void>
}) {
  const [name, setName] = useState("")
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (!name.trim()) return
            await onSubmit(name.trim()).then(() => setName(""), () => undefined)
          }}
        >
          <DialogHeader>
            <DialogTitle>New WooCommerce shop</DialogTitle>
            <DialogDescription>
              Starts WordPress, WooCommerce and MariaDB in Docker on this machine, with cash on delivery and one sample
              product.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5 py-4">
            <Label htmlFor="shop-name">Shop name</Label>
            <Input id="shop-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Coffee" required minLength={2} maxLength={60} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? "Starting…" : "Create shop"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ConnectDialog({
  open,
  onOpenChange,
  busy,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  busy: boolean
  onSubmit: (input: ConnectInput) => Promise<void>
}) {
  const [platform, setPlatform] = useState<Platform>("shopify")
  const [shopifyAuth, setShopifyAuth] = useState<"token" | "client">("token")
  const [f, setF] = useState<Record<string, string>>({})
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF((prev) => ({ ...prev, [k]: e.target.value }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const input: ConnectInput =
      platform === "shopify"
        ? {
            platform,
            name: f.name || undefined,
            shopDomain: f.shopDomain ?? "",
            ...(shopifyAuth === "token" ? { accessToken: f.accessToken } : { clientId: f.clientId, clientSecret: f.clientSecret }),
          }
        : { platform, name: f.name || undefined, url: f.url ?? "", username: f.username ?? "", appPassword: f.appPassword ?? "" }
    await onSubmit(input).then(() => setF({}), () => undefined)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Connect a store</DialogTitle>
            <DialogDescription>Credentials are checked against the store, then saved encrypted. The agent never sees them.</DialogDescription>
          </DialogHeader>

          <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-xs">
            {(["shopify", "woocommerce"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPlatform(p)}
                className={cn("rounded-md py-1.5 font-medium", platform === p ? "bg-background shadow-xs" : "text-muted-foreground")}
              >
                {PLATFORM_LABEL[p]}
              </button>
            ))}
          </div>

          <div className="grid gap-3 py-4">
            {platform === "shopify" ? (
              <>
                <Field id="shopDomain" label="Store domain" placeholder="acme.myshopify.com" value={f.shopDomain} onChange={set("shopDomain")} required />
                <div className="flex gap-3 text-[11px]">
                  <label className="flex items-center gap-1">
                    <input type="radio" checked={shopifyAuth === "token"} onChange={() => setShopifyAuth("token")} /> Admin API access token
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="radio" checked={shopifyAuth === "client"} onChange={() => setShopifyAuth("client")} /> Client ID + secret
                  </label>
                </div>
                {shopifyAuth === "token" ? (
                  <Field id="accessToken" label="Admin API access token" placeholder="shpat_…" type="password" value={f.accessToken} onChange={set("accessToken")} required />
                ) : (
                  <>
                    <Field id="clientId" label="Client ID" value={f.clientId} onChange={set("clientId")} required />
                    <Field id="clientSecret" label="Client secret" type="password" value={f.clientSecret} onChange={set("clientSecret")} required />
                  </>
                )}
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Create a free development store, then an app with Admin API scopes for products, orders, inventory and
                  online store pages. Install it on the store and copy its token (or client ID and secret).
                </p>
              </>
            ) : (
              <>
                <Field id="url" label="Site URL" placeholder="https://shop.example.com" value={f.url} onChange={set("url")} required />
                <Field id="username" label="WordPress username" value={f.username} onChange={set("username")} required />
                <Field id="appPassword" label="Application password" type="password" value={f.appPassword} onChange={set("appPassword")} required />
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  In WordPress go to Users → Profile → Application Passwords. The user needs the Shop Manager or
                  Administrator role.
                </p>
              </>
            )}
            <Field id="name" label="Display name (optional)" placeholder="Uses the store's own name" value={f.name} onChange={set("name")} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? "Checking…" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field({
  id,
  label,
  ...props
}: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input id={id} {...props} value={props.value ?? ""} />
    </div>
  )
}
