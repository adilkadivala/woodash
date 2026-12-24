import { Badge } from "@/components/ui/badge"
import { CheckCircle2Icon, AlertCircleIcon, Loader2Icon } from "lucide-react"
import type { StoreStatus } from "@/types/api"
import { cn } from "@/lib/utils"

export function StoreStatusBadge({ status, error, className }: { status: StoreStatus; error?: string | null; className?: string }) {
  if (status === "ready") {
    return (
      <Badge variant="outline" className={cn("gap-1.5 border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400", className)}>
        <CheckCircle2Icon className="size-3" />
        Ready
      </Badge>
    )
  }
  if (status === "creating") {
    return (
      <Badge variant="outline" className={cn("gap-1.5 border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-400", className)}>
        <Loader2Icon className="size-3 animate-spin" />
        Creating
      </Badge>
    )
  }
  return (
    <Badge variant="outline" title={error ?? undefined} className={cn("gap-1.5 border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400", className)}>
      <AlertCircleIcon className="size-3" />
      Failed
    </Badge>
  )
}

export function OutcomeBadge({ outcome, className }: { outcome: "success" | "error"; className?: string }) {
  return outcome === "success" ? (
    <Badge variant="outline" className={cn("gap-1 border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400", className)}>
      <CheckCircle2Icon className="size-3" />
      OK
    </Badge>
  ) : (
    <Badge variant="outline" className={cn("gap-1 border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400", className)}>
      <AlertCircleIcon className="size-3" />
      Error
    </Badge>
  )
}
