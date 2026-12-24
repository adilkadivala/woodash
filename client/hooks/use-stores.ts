"use client"

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import type { Store } from "@/types/api"
import { toast } from "sonner"

export type ConnectInput =
  | { platform: "shopify"; name?: string; shopDomain: string; accessToken?: string; clientId?: string; clientSecret?: string }
  | { platform: "woocommerce"; name?: string; url: string; username: string; appPassword: string }

export function useStores() {
  const queryClient = useQueryClient()

  const { data, isLoading, refetch } = useQuery<{ stores: Store[]; docker: boolean }>({
    queryKey: ["stores"],
    queryFn: () => api("/stores"),
    refetchInterval: (query) =>
      (query.state.data?.stores ?? []).some((s) => s.status === "creating") ? 3000 : false,
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["stores"] })

  const create = useMutation({
    mutationFn: (name: string) => api<{ store: Store }>("/stores", { method: "POST", body: JSON.stringify({ name }) }),
    onSuccess: () => {
      invalidate()
      toast.success("Creating your shop. This takes 1-4 minutes.")
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const connect = useMutation({
    mutationFn: (input: ConnectInput) =>
      api<{ store: Store }>("/stores/connect", { method: "POST", body: JSON.stringify(input) }),
    onSuccess: ({ store }) => {
      invalidate()
      toast.success(`Connected ${store.name}`)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const remove = useMutation({
    mutationFn: (slug: string) => api<{ deleted: string }>(`/stores/${slug}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate()
      toast.success("Store removed")
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return {
    stores: data?.stores ?? [],
    docker: data?.docker ?? false,
    isLoading,
    refetch,
    createShop: create.mutateAsync,
    isCreating: create.isPending,
    connectStore: connect.mutateAsync,
    isConnecting: connect.isPending,
    deleteStore: remove.mutateAsync,
  }
}

export function getAdminLogin(slug: string) {
  return api<{ adminUrl: string; username: string; password: string }>(`/stores/${slug}/admin-login`)
}
