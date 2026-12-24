"use client"

import { useState } from "react"
import { useActivity } from "@/hooks/use-activity"
import { useStores } from "@/hooks/use-stores"
import { OutcomeBadge } from "@/components/shared/status-badge"
import { RelativeTime } from "@/components/shared/relative-time"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

export default function ActivityPage() {
  const [store, setStore] = useState("")
  const [outcome, setOutcome] = useState("")
  const { logs, isLoading } = useActivity({ store: store || undefined, outcome: outcome || undefined })
  const { stores } = useStores()

  return (
    <div className="flex flex-col gap-6 px-4 lg:px-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Activity</h2>
        <p className="mt-1 text-xs text-muted-foreground">Every action the agent took on your stores.</p>
      </div>
      <Card className="shadow-2xs">
        <CardHeader className="flex flex-row items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="text-sm">Agent actions</CardTitle>
            <CardDescription className="text-xs">Newest first. Refreshes every 10 seconds.</CardDescription>
          </div>
          <div className="flex gap-2 text-xs">
            <select value={store} onChange={(e) => setStore(e.target.value)} className="rounded-md border bg-background px-2 py-1">
              <option value="">All stores</option>
              {stores.map((s) => (
                <option key={s.id} value={s.slug}>
                  {s.name}
                </option>
              ))}
            </select>
            <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className="rounded-md border bg-background px-2 py-1">
              <option value="">All results</option>
              <option value="success">OK</option>
              <option value="error">Errors</option>
            </select>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="overflow-hidden rounded-md border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 text-xs">
                  <TableHead>When</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Store</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead className="text-right">Time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-xs text-muted-foreground">
                      {isLoading ? "Loading…" : "No actions yet. Ask the agent to do something."}
                    </TableCell>
                  </TableRow>
                ) : (
                  logs.map((row) => (
                    <TableRow key={row.id} className="text-xs">
                      <TableCell>
                        <RelativeTime date={row.ts} />
                      </TableCell>
                      <TableCell className="font-mono">{row.toolName}</TableCell>
                      <TableCell className="font-mono">{row.storeSlug ?? "-"}</TableCell>
                      <TableCell>
                        <OutcomeBadge outcome={row.outcome} />
                        {row.errorMessage && (
                          <p className="mt-1 max-w-md truncate text-[10px] text-muted-foreground" title={row.errorMessage}>
                            {row.errorMessage}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.durationMs != null ? `${row.durationMs} ms` : "-"}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
