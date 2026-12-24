"use client"

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import type { User } from "@/types/api"
import { useRouter } from "next/navigation"

export function useMe() {
  const router = useRouter()
  const queryClient = useQueryClient()

  const { data, isLoading, error } = useQuery<{ user: User }>({
    queryKey: ["me"],
    queryFn: () => api<{ user: User }>("/auth/me"),
    staleTime: 60 * 1000,
    retry: false,
  })

  const logoutMutation = useMutation({
    mutationFn: () => api<void>("/auth/logout", { method: "POST" }),
    onSettled: () => {
      queryClient.clear()
      router.push("/login")
    },
  })

  return {
    user: data?.user,
    isLoading,
    error,
    logout: logoutMutation.mutate,
    isLoggingOut: logoutMutation.isPending,
  }
}
