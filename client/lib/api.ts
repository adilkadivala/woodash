export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
      credentials: "same-origin",
    })
  } catch {
    throw new ApiError(502, "SERVER_UNREACHABLE", "Cannot reach the Shop Agent server.")
  }

  if (res.status === 401 && path !== "/auth/login" && path !== "/auth/logout" && typeof window !== "undefined") {
    window.dispatchEvent(new Event("auth:expired"))
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new ApiError(res.status, body?.error?.code ?? "UNKNOWN", body?.error?.message ?? res.statusText)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}
