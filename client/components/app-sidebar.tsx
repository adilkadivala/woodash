"use client"

import * as React from "react"
import Link from "next/link"
import { NavMain, type NavItem } from "@/components/nav-main"
import { NavUser } from "@/components/nav-user"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { BotIcon, ScrollTextIcon, ShoppingBagIcon, StoreIcon } from "lucide-react"

const NAV: NavItem[] = [
  { title: "Stores", url: "/", icon: StoreIcon },
  { title: "Agent", url: "/chat", icon: BotIcon },
  { title: "Activity", url: "/activity", icon: ScrollTextIcon },
]

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton className="data-[slot=sidebar-menu-button]:p-1.5!" render={<Link href="/" />}>
              <div className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <ShoppingBagIcon className="size-4" />
              </div>
              <div className="grid flex-1 text-left">
                <span className="text-sm font-bold tracking-tight">Shop Agent</span>
                <span className="text-[10px] text-muted-foreground leading-none">Shopify · WooCommerce</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={NAV} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
    </Sidebar>
  )
}
