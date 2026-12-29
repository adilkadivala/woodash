export type Platform = "shopify" | "woocommerce"
export type StoreStatus = "creating" | "ready" | "failed"

export interface Store {
  id: string
  slug: string
  name: string
  platform: Platform
  origin: "created" | "connected"
  status: StoreStatus
  lastError: string | null
  url: string
  adminUrl: string | null
  createdAt: string
}

export interface User {
  id: string
  email: string
  name: string
  createdAt: string
}

export interface ActivityRow {
  id: number
  ts: string
  storeSlug: string | null
  toolName: string
  durationMs: number | null
  outcome: "success" | "error"
  errorMessage: string | null
}

export interface Conversation {
  id: string
  userId: string
  title: string
  createdAt: string
  updatedAt: string
}

export interface SavedToolCall {
  id: string
  name: string
  arguments: string
  status: "success" | "error"
  durationMs: number
  result: string
}

export interface Message {
  id: string
  conversationId: string
  role: "user" | "assistant"
  content: string | null
  toolCalls?: SavedToolCall[] | null
  parts?: SavedPart[] | null
  createdAt: string
}

/** One step of an assistant reply, in order. */
export type SavedPart =
  | { type: "thinking"; id: string; text: string; durationMs: number }
  | { type: "tool"; id: string }
  | { type: "text"; text: string }

export type ChatEvent =
  | { type: "token"; data: { text: string } }
  | { type: "thinking_start"; data: { id: string } }
  | { type: "thinking_delta"; data: { id: string; text: string } }
  | { type: "thinking_end"; data: { id: string; durationMs: number } }
  | { type: "tool_call"; data: { id: string; name: string; arguments?: string; status?: "preparing" | "running" } }
  | { type: "tool_result"; data: { id: string; name?: string; ok?: boolean; durationMs?: number; result?: string } }
  | { type: "error"; data: { code?: string; message: string } }
  | { type: "done"; data: Record<string, never> }
