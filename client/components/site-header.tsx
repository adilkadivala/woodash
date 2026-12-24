"use client"

import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import { Button } from "@/components/ui/button"
import { MoonIcon, SunIcon } from "lucide-react"

const ROUTE_TITLES: Record<string, string> = {
  "/": "Stores",
  "/stores": "Stores",
  "/chat": "Agent",
  "/activity": "Activity",
}

export function SiteHeader() {
  const pathname = usePathname()
  const { resolvedTheme, setTheme } = useTheme()

  const pageTitle = ROUTE_TITLES[pathname] ?? (pathname.startsWith("/chat/") ? "Agent" : "Shop Agent")

  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)">
      <div className="flex w-full items-center justify-between px-4 lg:px-6">
        <div className="flex items-center gap-2">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mx-2 h-4" />
          <h1 className="text-sm font-semibold tracking-tight text-foreground">{pageTitle}</h1>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            className="cursor-pointer text-muted-foreground hover:text-foreground"
            title="Toggle theme (Press 'd')"
          >
            {resolvedTheme === "dark" ? <SunIcon className="size-3.5" /> : <MoonIcon className="size-3.5" />}
            <span className="sr-only">Toggle theme</span>
          </Button>
        </div>
      </div>
    </header>
  )
}
