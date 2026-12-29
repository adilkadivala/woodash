"use client"

import { useState } from "react"
import { BrainIcon, ChevronDownIcon, ChevronRightIcon, Loader2Icon } from "lucide-react"

/** A collapsible "Thinking… / Thought for Ns" step showing Claude's summarised reasoning. */
export function ThinkingBlock({
  text,
  durationMs,
  done,
}: {
  text: string
  durationMs?: number
  done: boolean
}) {
  const [open, setOpen] = useState(false)
  const showBody = (open || !done) && text.trim().length > 0
  const label = done
    ? `Thought for ${Math.max(1, Math.round((durationMs ?? 0) / 1000))}s`
    : "Thinking…"

  return (
    <div className="my-1 max-w-xl text-xs">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={!text.trim()}
        className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors cursor-pointer disabled:cursor-default"
      >
        {done ? <BrainIcon className="size-3.5" /> : <Loader2Icon className="size-3.5 animate-spin" />}
        <span className={done ? "" : "animate-pulse"}>{label}</span>
        {text.trim() && (open ? <ChevronDownIcon className="size-3" /> : <ChevronRightIcon className="size-3" />)}
      </button>
      {showBody && (
        <div className="mt-1 ml-1.5 border-l-2 pl-3 text-muted-foreground italic whitespace-pre-wrap max-h-48 overflow-y-auto">
          {text}
        </div>
      )}
    </div>
  )
}
