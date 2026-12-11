import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  CalendarDays, CalendarSearch, DatabaseBackup, Inbox, Megaphone, KeyRound, ClipboardList, Container, LayoutDashboard, LogOut, MapPin, Menu, Sparkles, ScrollText, Settings, ShipWheel, Tag, Truck, UserCircle, Users, Wrench,
  type LucideIcon,
} from "lucide-react";
import { useAuth, useCan } from "@/lib/auth";
import { api } from "@/lib/api";
import "@/features/booking/i18n";
import "@/features/pricing/i18n";
import "@/features/fleetmap/i18n";
import "@/features/claude/i18n.claude";
import { setLocale, currentLocale } from "@/i18n";
import { cn } from "@/lib/utils";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

type Gate = { module: Parameters<ReturnType<typeof useCan>>[0] } | { flag: "audit.view" };
interface NavEntry { to: string; labelKey: string; icon: LucideIcon; gate: Gate; end?: boolean; badge?: "bookingNew" }

const MAIN: NavEntry[] = [
  { to: "/", labelKey: "nav.dashboard", icon: LayoutDashboard, gate: { module: "dashboard" }, end: true },
  { to: "/inventory", labelKey: "nav.inventory", icon: Truck, gate: { module: "trailers" } },
  { to: "/models", labelKey: "nav.models", icon: Container, gate: { module: "models" } },
  { to: "/maintenance", labelKey: "nav.maintenance", icon: Wrench, gate: { module: "maintenance" } },
  { to: "/calendar", labelKey: "nav.calendar", icon: CalendarDays, gate: { module: "calendar" } },
  { to: "/availability", labelKey: "nav.availability", icon: CalendarSearch, gate: { module: "calendar" } },
  { to: "/agenda", labelKey: "nav.agenda", icon: ClipboardList, gate: { module: "agenda" } },
  { to: "/booking-requests", labelKey: "nav.bookingRequests", icon: Inbox, gate: { module: "booking_requests" }, badge: "bookingNew" },
  { to: "/customers", labelKey: "nav.customers", icon: Users, gate: { module: "customers" } },
  { to: "/map", labelKey: "nav.fleetMap", icon: MapPin, gate: { module: "fleet_map" } },
  { to: "/pricing", labelKey: "nav.pricing", icon: Tag, gate: { module: "pricing" } },
  { to: "/marketing", labelKey: "nav.marketing", icon: Megaphone, gate: { module: "marketing" } },
];
const ADMIN: NavEntry[] = [
  { to: "/admin/users", labelKey: "nav.users", icon: ShipWheel, gate: { module: "users" } },
  { to: "/admin/settings", labelKey: "nav.settings", icon: Settings, gate: { module: "settings" } },
  { to: "/admin/api", labelKey: "nav.apiAdmin", icon: KeyRound, gate: { module: "api" } },
  { to: "/admin/backup", labelKey: "nav.backup", icon: DatabaseBackup, gate: { module: "backup" } },
  { to: "/admin/audit", labelKey: "nav.audit", icon: ScrollText, gate: { flag: "audit.view" } },
];

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const visible = (e: NavEntry) => ("flag" in e.gate ? can.flag(e.gate.flag) : can(e.gate.module, "view"));
  const canBooking = can("booking_requests", "view");
  const newCount = useQuery({
    queryKey: ["booking-requests", "new-count"], queryFn: api.bookingRequests.newCount,
    enabled: canBooking, refetchInterval: 60_000,
  });
  const badgeCount = canBooking ? (newCount.data?.count ?? 0) : 0;
  const badgeLabel = t("booking.pending", { count: badgeCount }) + (newCount.data ? ` (${t("booking.pendingDetail", { booking: newCount.data.bookingCount, callback: newCount.data.callbackCount })})` : "");
  const main = MAIN.filter(visible);
  const admin = ADMIN.filter(visible);
  const link = (e: NavEntry) => (
    <NavLink
      key={e.to}
      to={e.to}
      end={e.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          "flex min-h-10 items-center gap-3 rounded-md px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary",
          isActive ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_3px_0_0_var(--sidebar-primary)]" : "text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-white",
        )
      }
    >
      <e.icon className="size-[1.1rem] shrink-0" aria-hidden="true" />
      <span className="flex-1">{t(e.labelKey)}</span>
      {e.badge === "bookingNew" && badgeCount > 0 ? (
        <span
          className="min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-center text-xs font-semibold leading-none text-primary-foreground"
          aria-label={badgeLabel} title={badgeLabel} role="status"
        >
          {badgeCount > 99 ? "99+" : badgeCount}
        </span>
      ) : null}
    </NavLink>
  );
  return (
    <nav className="flex flex-col gap-1 p-3">
      {main.map(link)}
      {admin.length > 0 && (
        <>
          <p className="mt-5 mb-1 px-3 text-[0.7rem] font-semibold uppercase tracking-widest text-sidebar-foreground/60">{t("nav.settingsGroup")}</p>
          {admin.map(link)}
        </>
      )}
    </nav>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <Link to="/" onClick={onNavigate} className="relative flex items-center justify-center border-b border-sidebar-border bg-navy px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <img src="/logo.png" alt="Arctic Cargo" className="h-14 w-auto" />
        <span aria-hidden="true" className="absolute bottom-0 left-0 h-[3px] w-16 bg-primary [clip-path:polygon(0_0,100%_0,calc(100%-8px)_100%,0_100%)]" />
      </Link>
      <ScrollArea className="min-h-0 flex-1"><NavList onNavigate={onNavigate} /></ScrollArea>
    </div>
  );
}

export default function AppLayout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const lng = currentLocale();
  const initials = (user?.name ?? "?").split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="min-h-screen bg-background lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className="sticky top-0 hidden h-screen lg:block"><SidebarContent /></aside>
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-sidebar-border bg-navy px-4 text-white shadow-card">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="text-white hover:bg-white/10 hover:text-white lg:hidden" aria-label={t("nav.openMenu")}>
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 border-sidebar-border bg-sidebar p-0 [&>button]:text-white">
              <SheetTitle className="sr-only">Arctic-Cargo</SheetTitle>
              <SheetDescription className="sr-only">{t("nav.openMenu")}</SheetDescription>
              <SidebarContent onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          <Link to="/" className="lg:hidden"><img src="/logo.png" alt="Arctic Cargo" className="h-8 w-auto" /></Link>
          <div className="flex-1" />
          <Button
            variant="ghost" size="sm" className="text-white hover:bg-white/10 hover:text-white"
            onClick={() => setLocale(lng === "fr" ? "en" : "fr")} aria-label={t("header.language")}
          >
            <span className={cn(lng === "fr" && "font-bold text-primary")}>FR</span>
            <span className="opacity-40">/</span>
            <span className={cn(lng === "en" && "font-bold text-primary")}>EN</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="gap-2 px-2 text-white hover:bg-white/10 hover:text-white">
                <Avatar className="size-7"><AvatarFallback className="bg-primary text-xs text-primary-foreground">{initials}</AvatarFallback></Avatar>
                <span className="hidden max-w-40 truncate text-sm sm:inline">{user?.name}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="font-normal">
                <div className="truncate text-sm font-medium">{user?.name}</div>
                <div className="truncate text-xs text-muted-foreground">{user?.roleName}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => navigate("/account")}><UserCircle className="size-4" />{t("header.myAccount")}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate("/mes-connexions-claude")}><Sparkles className="size-4" />{t("claude.mine.menu")}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void logout().then(() => navigate("/login"))}><LogOut className="size-4" />{t("header.logout")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <main id="main" className="mx-auto w-full min-w-0 max-w-[88rem] flex-1 p-4 sm:p-6 lg:p-8"><RouteErrorBoundary><Outlet /></RouteErrorBoundary></main>
      </div>
    </div>
  );
}
