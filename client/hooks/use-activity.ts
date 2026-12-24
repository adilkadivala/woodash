"use client"

import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api"
import type { ActivityRow } from "@/types/api"

export function useActivity(filters: { store?: string; outcome?: string } = {}) {
  const params = new URLSearchParams()
  if (filters.store) params.set("store", filters.store)
  if (filters.outcome) params.set("outcome", filters.outcome)
  const qs = params.toString()
  const { data, isLoading, refetch } = useQuery<{ logs: ActivityRow[] }>({
    queryKey: ["activity", qs],
    queryFn: () => api(`/activity${qs ? `?${qs}` : ""}`),
    refetchInterval: 10_000,
  })
  return { logs: data?.logs ?? [], isLoading, refetch }
}
