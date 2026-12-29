"use client"

import { useState, useRef, useEffect } from "react"
import { streamChat } from "@/lib/sse"
import { ToolCallCard, type ToolCallState } from "./tool-call-card"
import { ThinkingBlock } from "./thinking-block"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  MessageSquareIcon,
  SendIcon,
  SquareIcon,
  PlusIcon,
  BotIcon,
  UserIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react"
import ReactMarkdown from "react-markdown"
import rehypeSanitize from "rehype-sanitize"
import remarkGfm from "remark-gfm"
import type { Conversation } from "@/types/api"
import { toast } from "sonner"
import { useQueryClient } from "@tanstack/react-query"
import { cn } from "@/lib/utils"
import {
  useConversations,
  useCreateConversation,
  useDeleteConversation,
  useMessages,
} from "@/hooks/use-chat"

/** One step of an assistant reply, shown in the order it happened. */
type UIPart =
  | { type: "thinking"; id: string; text: string; durationMs?: number; done: boolean }
  | { type: "tool"; id: string }
  | { type: "text"; text: string }

interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  toolCalls?: ToolCallState[]
  parts?: UIPart[]
}

/** The status line under a streaming reply: what the agent is doing right now. */
function currentActivity(msg: ChatMessage): string | null {
  const last = msg.parts?.[msg.parts.length - 1]
  const running = (msg.toolCalls ?? []).filter((t) => t.status === "running" || t.status === "preparing")
  if (running.length) return running.length > 1 ? `Running ${running.length} steps in parallel…` : "Working…"
  if (!last) return "Thinking…"
  if (last.type === "thinking" && !last.done) return null
  if (last.type === "text") return null
  return "Thinking…"
}

const EXAMPLE_PROMPTS = [
  "Create a WooCommerce shop called Acme Coffee with 3 coffee products and an About page.",
  "What sold today in my stores? Give me revenue and the top products.",
  "List open orders and mark the oldest one as completed.",
]

export function ChatInterface({
  initialConversationId,
}: {
  initialConversationId?: string
}) {
  const queryClient = useQueryClient()
  const { data: convData, isLoading: convLoading } = useConversations()
  const createConversation = useCreateConversation()
  const deleteConversation = useDeleteConversation()

  const conversations = convData?.conversations ?? []

  const [activeConvId, setActiveConvId] = useState<string | undefined>(
    initialConversationId
  )

  useEffect(() => {
    if (activeConvId) return
    if (conversations.length > 0) {
      setActiveConvId(conversations[0].id)
    }
  }, [conversations, activeConvId])

  const { data: msgData } = useMessages(activeConvId)
  const [messages, setMessages] = useState<ChatMessage[]>([])

  // While a reply streams, keep the local timeline; a refetch would wipe it.
  const streamingRef = useRef(false)

  useEffect(() => {
    if (streamingRef.current) return
    if (!msgData?.messages) {
      setMessages([])
      return
    }
    setMessages(
      msgData.messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({
          id: m.id,
          role: m.role as "user" | "assistant",
          content: m.content || "",
          toolCalls: m.toolCalls ?? undefined,
          parts: m.parts?.map((p) => (p.type === "thinking" ? { ...p, done: true } : p)),
        }))
    )
  }, [msgData, activeConvId])

  const [input, setInput] = useState("")
  const [isStreaming, setIsStreaming] = useState(false)
  const abortControllerRef = useRef<AbortController | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }

  useEffect(() => {
    scrollToBottom()
  }, [messages, isStreaming])

  const handleCreateNewChat = async () => {
    try {
      const { conversation } = await createConversation.mutateAsync("New chat")
      setActiveConvId(conversation.id)
      setMessages([])
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to create conversation")
    }
  }

  const handleDeleteChat = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    deleteConversation.mutate(id, {
      onSuccess: () => {
        if (activeConvId === id) {
          const next = conversations.filter((c) => c.id !== id)
          setActiveConvId(next[0]?.id)
          setMessages([])
        }
        toast.success("Conversation deleted")
      },
      onError: (err: Error) => toast.error(err.message || "Failed to delete"),
    })
  }

  const handleSendMessage = async (textToSend?: string) => {
    const content = (textToSend || input).trim()
    if (!content || isStreaming) return

    let convId = activeConvId
    if (!convId) {
      try {
        const { conversation } = await createConversation.mutateAsync(
          content.slice(0, 36) + (content.length > 36 ? "..." : "")
        )
        convId = conversation.id
        setActiveConvId(convId)
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : "Failed to start conversation")
        return
      }
    }

    setInput("")

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-user`,
      role: "user",
      content,
    }

    const assistantMsgId = `msg-${Date.now()}-assistant`
    const assistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      toolCalls: [],
      parts: [],
    }

    streamingRef.current = true
    setMessages((prev) => [...prev, userMsg, assistantMsg])
    setIsStreaming(true)

    // Update conversation title from first user message if default
    const activeConv = conversations.find((c) => c.id === convId)
    if (activeConv && (activeConv.title === "New chat" || messages.length === 0)) {
      /* title updates are cosmetic; server keeps initial title */
    }

    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      const generator = streamChat(convId, content, controller.signal)

      const update = (fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? fn(m) : m)))

      for await (const event of generator) {
        if (event.type === "token") {
          const text = event.data.text
          update((m) => {
            const parts = [...(m.parts ?? [])]
            const last = parts[parts.length - 1]
            if (last?.type === "text") parts[parts.length - 1] = { ...last, text: last.text + text }
            else parts.push({ type: "text", text })
            return { ...m, content: m.content + text, parts }
          })
        } else if (event.type === "thinking_start") {
          const id = event.data.id
          update((m) => ({ ...m, parts: [...(m.parts ?? []), { type: "thinking", id, text: "", done: false }] }))
        } else if (event.type === "thinking_delta") {
          const { id, text } = event.data
          update((m) => ({
            ...m,
            parts: (m.parts ?? []).map((p) => (p.type === "thinking" && p.id === id ? { ...p, text: p.text + text } : p)),
          }))
        } else if (event.type === "thinking_end") {
          const { id, durationMs } = event.data
          update((m) => ({
            ...m,
            parts: (m.parts ?? []).map((p) => (p.type === "thinking" && p.id === id ? { ...p, durationMs, done: true } : p)),
          }))
        } else if (event.type === "tool_call") {
          const { id, name, arguments: args, status } = event.data
          update((m) => {
            const calls = m.toolCalls ?? []
            const exists = calls.some((c) => c.id === id)
            const toolCalls: ToolCallState[] = exists
              ? calls.map((c) => (c.id === id ? { ...c, arguments: args || c.arguments, status: status ?? "running" } : c))
              : [...calls, { id, name, arguments: args, status: status ?? "running" }]
            const parts = exists ? m.parts : [...(m.parts ?? []), { type: "tool" as const, id }]
            return { ...m, toolCalls, parts }
          })
        } else if (event.type === "tool_result") {
          const { id, ok, durationMs, result } = event.data
          update((m) => ({
            ...m,
            toolCalls: (m.toolCalls ?? []).map((tc) =>
              tc.id === id ? { ...tc, status: ok === false ? "error" : "success", durationMs, result } : tc
            ),
          }))
        } else if (event.type === "error") {
          const note = `**Error:** ${event.data.message || "Agent error"}`
          update((m) => ({
            ...m,
            content: m.content ? `${m.content}\n\n${note}` : note,
            parts: [...(m.parts ?? []), { type: "text", text: note }],
          }))
        } else if (event.type === "done") {
          break
        }
      }
    } catch (err: any) {
      if (!controller.signal.aborted) {
        toast.error(err.message || "Failed to stream chat")
      }
    } finally {
      setIsStreaming(false)
      streamingRef.current = false
      abortControllerRef.current = null
      void queryClient.invalidateQueries({ queryKey: ["messages", convId] })
      // The agent may have created or changed stores.
      void queryClient.invalidateQueries({ queryKey: ["stores"] })
      void queryClient.invalidateQueries({ queryKey: ["activity"] })
    }
  }

  const handleStopStreaming = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      setIsStreaming(false)
      toast.info("Generation stopped by user")
    }
  }

  return (
    <div className="flex h-[calc(100vh-var(--header-height)-5rem)] rounded-xl border bg-card shadow-xs overflow-hidden mx-4 lg:mx-6">
      {/* Left rail - Conversations list */}
      <aside className="w-64 border-r bg-muted/20 flex flex-col justify-between shrink-0 hidden md:flex">
        <div className="p-3 border-b flex items-center justify-between">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            Conversations
          </span>
          <Button
            size="icon-xs"
            variant="outline"
            onClick={handleCreateNewChat}
            title="New Conversation"
          >
            <PlusIcon className="size-3.5" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {convLoading && conversations.length === 0 && (
            <p className="text-xs text-muted-foreground px-2">Loading conversations…</p>
          )}
          {conversations.map((conv) => {
            const isActive = conv.id === activeConvId
            return (
              <div
                key={conv.id}
                onClick={() => {
                  setActiveConvId(conv.id)
                }}
                className={cn(
                  "group flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium cursor-pointer transition-colors",
                  isActive
                    ? "bg-primary text-primary-foreground font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                <div className="flex items-center gap-2 truncate">
                  <MessageSquareIcon className="size-3.5 shrink-0 opacity-70" />
                  <span className="truncate">{conv.title}</span>
                </div>
                {conversations.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => handleDeleteChat(conv.id, e)}
                    className={cn(
                      "opacity-0 group-hover:opacity-100 p-0.5 hover:text-destructive transition-opacity cursor-pointer",
                      isActive ? "hover:text-primary-foreground/80" : ""
                    )}
                  >
                    <Trash2Icon className="size-3" />
                  </button>
                )}
              </div>
            )
          })}
        </div>

        <div className="p-3 border-t bg-muted/10 text-[11px] text-muted-foreground">
          Every action is logged under Activity
        </div>
      </aside>

      {/* Main chat window */}
      <div className="flex flex-1 flex-col justify-between overflow-hidden bg-background">
        {/* Messages feed */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center max-w-lg mx-auto py-12">
              <div className="size-12 rounded-full bg-primary/10 flex items-center justify-center text-primary mb-3">
                <SparklesIcon className="size-6" />
              </div>
              <h3 className="text-base font-bold text-foreground">Shop Agent</h3>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                Create shops and run your Shopify and WooCommerce stores in plain language: products, prices, stock, orders, pages and sales.
              </p>

              <div className="grid grid-cols-1 gap-2 mt-6 w-full text-left">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                  Try asking:
                </span>
                {EXAMPLE_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => handleSendMessage(prompt)}
                    className="rounded-lg border bg-card p-2.5 text-xs text-foreground hover:border-primary/50 hover:bg-muted/40 transition-colors cursor-pointer text-left font-medium"
                  >
                    &ldquo;{prompt}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={cn(
                  "flex gap-3 text-xs leading-relaxed max-w-3xl",
                  msg.role === "user" ? "ml-auto justify-end" : "mr-auto w-full"
                )}
              >
                {msg.role === "assistant" && (
                  <div className="size-7 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shrink-0 mt-0.5">
                    <BotIcon className="size-4" />
                  </div>
                )}

                <div
                  className={cn(
                    "rounded-xl p-3.5 space-y-2 min-w-0",
                    msg.role === "user"
                      ? "bg-primary text-primary-foreground font-medium rounded-tr-none"
                      : "bg-muted/40 border text-foreground rounded-tl-none w-full max-w-2xl"
                  )}
                >
                  {msg.role === "assistant" && msg.parts && msg.parts.length > 0 ? (
                    <>
                      {msg.parts.map((part, i) => {
                        if (part.type === "thinking") {
                          return <ThinkingBlock key={part.id} text={part.text} durationMs={part.durationMs} done={part.done} />
                        }
                        if (part.type === "tool") {
                          const call = msg.toolCalls?.find((c) => c.id === part.id)
                          return call ? <ToolCallCard key={part.id} call={call} /> : null
                        }
                        return (
                          <div key={`text-${i}`} className="prose prose-sm dark:prose-invert max-w-none text-xs prose-table:text-xs prose-th:px-2 prose-td:px-2 prose-table:my-2 overflow-x-auto">
                            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{part.text}</ReactMarkdown>
                          </div>
                        )
                      })}
                      {isStreaming && msg.id === messages[messages.length - 1]?.id && currentActivity(msg) && (
                        <p className="flex items-center gap-1.5 text-muted-foreground animate-pulse">
                          <span className="size-1.5 rounded-full bg-primary" />
                          {currentActivity(msg)}
                        </p>
                      )}
                    </>
                  ) : msg.role === "assistant" ? (
                    <>
                      {/* Older replies saved before step timelines: tool cards, then text */}
                      {msg.toolCalls && msg.toolCalls.length > 0 && (
                        <div className="space-y-1 mb-2">
                          {msg.toolCalls.map((tc) => (
                            <ToolCallCard key={tc.id} call={tc} />
                          ))}
                        </div>
                      )}
                      <div className="prose prose-sm dark:prose-invert max-w-none text-xs prose-table:text-xs prose-th:px-2 prose-td:px-2 prose-table:my-2 overflow-x-auto">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
                          {msg.content || (isStreaming ? "Thinking…" : "_No reply._")}
                        </ReactMarkdown>
                      </div>
                    </>
                  ) : (
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  )}
                </div>

                {msg.role === "user" && (
                  <div className="size-7 rounded-lg bg-muted text-muted-foreground flex items-center justify-center shrink-0 mt-0.5">
                    <UserIcon className="size-4" />
                  </div>
                )}
              </div>
            ))
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Composer */}
        <div className="p-3 border-t bg-card/60 backdrop-blur-xs">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              handleSendMessage()
            }}
            className="flex items-end gap-2"
          >
            <Textarea
              placeholder="Ask the agent to add products, handle orders, or report sales… (Enter to send, Shift+Enter for newline)"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault()
                  handleSendMessage()
                }
              }}
              disabled={isStreaming}
              rows={2}
              className="resize-none text-xs min-h-[52px] max-h-32"
            />

            {isStreaming ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleStopStreaming}
                className="gap-1 cursor-pointer shrink-0 h-[52px]"
              >
                <SquareIcon className="size-3.5 fill-current" />
                Stop
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={!input.trim()}
                size="sm"
                className="gap-1 cursor-pointer shrink-0 h-[52px]"
              >
                <SendIcon className="size-3.5" />
                Send
              </Button>
            )}
          </form>
        </div>
      </div>
    </div>
  )
}
