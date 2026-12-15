"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode, useSyncExternalStore } from "react";
import type { Role } from "@bmerc/shared";
import { Avatar, RoleBadge, roleDoes, roleKey, roleLabel, roleStyle, workplace } from "./role";
import { SessionProvider, useSession, WELCOME_HIDDEN_PREFIX } from "@/lib/session";
import { Icon, type IconName } from "./icons";
import { SupportChat } from "./support-chat";
import { Toaster } from "./toaster";
import { JOB_VIEW_PATHS } from "./job-views";
import { Button, ButtonLink, Card } from "./ui";
import { useApi } from "@/lib/use-api";
import type { Me, PartRequestNews, Usage } from "@/lib/types";
import { api, OFFLINE_MESSAGE } from "@/lib/api";
import { FreshPage } from "./fresh-page";

interface NavItem {
  label: string;
  href: string;
  icon: IconName;
  roles: Role[] | "all";
  /** Other pages that belong under this item (highlights it there). */
  also?: string[];
  /** Show the number of part requests waiting. */
  badge?: "partRequests" | "partNews" | "support";
}

// The company menu runs in the order the work happens: daily repair work first (dashboard, receive a device
// from a customer, hand jobs to technicians), then stock and parts, then company setup that is touched rarely.
const noSubscribe = () => () => {};
const ADMIN: Role[] = ["company_admin", "site_manager"];
const BENCH: Role[] = ["head_technician", "technician"];
const NAV: Array<{ group: string; items: NavItem[] }> = [
  {
    group: "Daily work",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: "grid", roles: ADMIN },
      // Office menu follows the work (owner's request 2026-12-08): Customers → Orders → Jobs → Devices.
      // Customers first: a repair starts when a customer brings a device in ("New order").
      { label: "Customers", href: "/customers", icon: "users", roles: ADMIN },
      // Stock keepers have no Jobs item: a job they open from a part request stays under Dashboard.
      { label: "Dashboard", href: "/dashboard", icon: "grid", roles: ["stock_keeper"], also: ["/jobs", "/board"] },
      // Technicians open Jobs on the board (their daily page); the office opens it on the list. Same name for both.
      { label: "Jobs", href: "/board", icon: "wrench", roles: BENCH, also: ["/jobs", "/job-cards"], badge: "partNews" },
      // What customers sent in: one order per delivery, with its items, its one invoice and the return (2026-12-06).
      { label: "Orders", href: "/orders", icon: "clipboard", roles: [...ADMIN, "head_technician"], also: ["/repair-invoices"] },
      // Every item being repaired. One menu item, three views (list, board, by technician): see JobViews.
      { label: "Jobs", href: "/jobs", icon: "wrench", roles: ADMIN, also: ["/board", "/job-cards"] },
      { label: "Scan", href: "/scan", icon: "qr", roles: BENCH },
      { label: "My team", href: "/team", icon: "users", roles: BENCH },
      // Every job a miner or board has had, found by its serial number (the same history a QR scan opens).
      { label: "Devices", href: "/devices", icon: "history", roles: [...ADMIN, ...BENCH] },
    ],
  },
  {
    group: "Stock & parts",
    items: [
      { label: "Part requests", href: "/stock/requests", icon: "box", roles: [...ADMIN, "stock_keeper", "head_technician"], badge: "partRequests" },
      // Stock keepers work in stock every day. Company admins get it too: in a small company the admin keeps the stock.
      { label: "Stock", href: "/stock", icon: "list", roles: ["company_admin", "site_manager", "stock_keeper"] },
      // One click to the parts list: add, edit or delete a part (and the miner models it fits) when a customer sends one that is not listed.
      { label: "Parts", href: "/parts", icon: "box", roles: ["company_admin", "stock_keeper"], also: ["/miner-models"] },
    ],
  },
  {
    group: "Company",
    items: [
      { label: "Reports", href: "/reports", icon: "chart", roles: ADMIN },
      { label: "Sites", href: "/sites", icon: "pin", roles: [...ADMIN, "stock_keeper"], also: ["/teams", "/stock", "/parts", "/technicians"] },
      { label: "Staff", href: "/users", icon: "users", roles: ADMIN },
      { label: "Subscription", href: "/subscription", icon: "doc", roles: ["company_admin"], also: ["/settings/company"] },
    ],
  },
];

// Platform owner menu, shown only to platform owner accounts. Same order idea as the company menu:
// daily checks first (payments waiting for approval, health), then companies, then money, then setup.
const OWNER_NAV: Array<{ group: string; items: NavItem[] }> = [
  {
    group: "Daily work",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: "grid", roles: "all" },
      { label: "Support inbox", href: "/platform/support", icon: "headset", roles: "all", badge: "support" },
      { label: "Pending payments", href: "/platform/pending", icon: "dollar", roles: "all" },
      { label: "Platform health", href: "/platform/health", icon: "heart", roles: "all" },
    ],
  },
  {
    group: "Companies",
    items: [
      { label: "Companies", href: "/platform/companies", icon: "building", roles: "all" },
      { label: "Sites", href: "/platform/sites", icon: "pin", roles: "all" },
      { label: "Quotas", href: "/platform/quotas", icon: "shield", roles: "all" },
    ],
  },
  {
    group: "Money",
    items: [
      { label: "Transactions", href: "/platform/transactions", icon: "list", roles: "all" },
      // Payment channels: card, USDT wallets and bank accounts for wire transfers.
      { label: "Payments", href: "/platform/payments", icon: "dollar", roles: "all" },
      { label: "Revenue", href: "/platform/revenue", icon: "dollar", roles: "all" },
      { label: "Reports", href: "/platform/reports", icon: "chart", roles: "all" },
    ],
  },
  {
    group: "Setup",
    items: [
      { label: "Plans", href: "/platform/plans", icon: "doc", roles: "all" },
      { label: "Miner models", href: "/platform/models", icon: "box", roles: "all" },
      // BMERC's own LINE, Facebook, Instagram… links for the home page footer.
      { label: "Social links", href: "/platform/social-links", icon: "globe", roles: "all" },
      { label: "Audit log", href: "/platform/audit", icon: "list", roles: "all" },
    ],
  },
];

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider fallback={<div className="p-10 text-center text-muted">Loading…</div>}>
      <Shell>{children}</Shell>
      <Toaster />
    </SessionProvider>
  );
}

/**
 * Menu: full width on wide screens, icon rail below 1024px, hidden on phones (below 640px).
 * The toggle flips that default: wide → rail, narrow → full menu over the page.
 */
function Shell({ children }: { children: ReactNode }) {
  const { me, logout } = useSession();
  const pathname = usePathname();
  // The query string, read in the browser (re-read on every render, which follows each navigation).
  const search = useSyncExternalStore(noSubscribe, () => window.location.search, () => "");
  const [flipped, setFlipped] = useState(false);
  const decider = !!me.role && ["stock_keeper", "company_admin", "site_manager", "head_technician"].includes(me.role);
  const pendingRequests = useApi<{ count: number }>(decider && me.company?.status === "active" ? "/part-requests/pending-count" : null);
  // Answers to the user's own part requests (usually a technician's) not seen yet: badge on Jobs + notice.
  const news = useApi<PartRequestNews[]>(!me.isPlatformAdmin && me.company?.status === "active" ? "/part-requests/news" : null);
  // Conversations with a message the platform owner has not read (Support inbox).
  const supportUnread = useApi<{ count: number }>(me.isPlatformAdmin ? "/platform/support/unread" : null);
  const badgeCount = (b: NavItem["badge"]) =>
    (b === "partRequests" ? pendingRequests.data?.count : b === "partNews" ? news.data?.length : b === "support" ? supportUnread.data?.count : 0) ?? 0;

  // A suspended company sees only this page, plus its subscription, invoices and billing details to pay.
  const billingPage = pathname === "/settings/company" || pathname === "/subscription" || pathname.startsWith("/subscription/");
  if (me.company && me.company.status !== "active" && !billingPage) {
    return (
      <>
        <Suspended name={me.company.name} isAdmin={me.role === "company_admin"} logout={logout} />
        <SupportChat />
      </>
    );
  }

  const visible = (i: NavItem) => i.roles === "all" || (!!me.role && i.roles.includes(me.role));
  const menu = me.isPlatformAdmin ? OWNER_NAV : NAV;
  const rk = roleKey(me);
  // Only one menu item lights up: the one whose path matches the current page most closely
  // (e.g. /stock/requests is "Part requests", not "Sites", even though Sites also covers /stock).
  const matchLen = (i: NavItem) =>
    Math.max(-1, ...[i.href, ...(i.also ?? [])].filter((h) => pathname === h || pathname.startsWith(`${h}/`)).map((h) => h.length));
  const visibleItems = menu.flatMap((g) => g.items.filter(visible));
  // "New order" on a customer's page opens /orders/new?customer=…: keep Customers lit there, not Orders.
  const fromCustomer = pathname === "/orders/new" && /[?&]customer=/.test(search) && visibleItems.some((i) => i.href === "/customers");
  const activeHref = fromCustomer
    ? "/customers"
    : visibleItems.reduce<{ href: string | null; len: number }>((best, i) => (matchLen(i) > best.len ? { href: i.href, len: matchLen(i) } : best), { href: null, len: -1 }).href;
  // Menu pages are the top of their section; every other page gets a "Back" link at the top left.
  // The three job views are tabs of one menu item, so each of them is a top page too.
  const menuPage = menu.some((g) => g.items.some((i) => visible(i) && i.href === pathname)) || (!me.isPlatformAdmin && JOB_VIEW_PATHS.includes(pathname));
  const homeHref = me.isPlatformAdmin || !(me.role === "technician" || me.role === "head_technician") ? "/dashboard" : "/board";
  const home = pathname === "/dashboard" || (pathname === "/board" && (me.role === "technician" || me.role === "head_technician"));

  // Classes for "shown when the menu is expanded" and the aside width, per screen size.
  const whenExpanded = flipped ? "inline lg:hidden" : "hidden lg:inline";
  const labelWhenExpanded = flipped ? "block lg:hidden" : "hidden lg:block";
  // Phones (below 640px): no rail, so the page gets the full width; ☰ opens the full menu over the page.
  const asideWidth = flipped ? "w-64 lg:w-[72px]" : "hidden sm:block w-[72px] lg:w-64";
  const mainMargin = flipped ? "lg:ml-[72px]" : "lg:ml-64";
  // Icon rail: icons centred with no side padding, as in the prototype.
  const linkPad = flipped ? "px-5 lg:justify-center lg:px-0" : "justify-center px-0 lg:justify-start lg:px-5";

  return (
    <div className="min-h-screen">
      <header className="fixed inset-x-0 top-0 z-30 flex h-16 items-center justify-between bg-white px-4 sm:px-6">
        <span aria-hidden className={`absolute inset-x-0 top-0 h-1 ${roleStyle(rk).bar}`} />
        <div className="flex items-center gap-3">
          <button
            onClick={() => setFlipped((f) => !f)}
            aria-label="Show or hide menu"
            className="flex h-9 w-10 items-center justify-center rounded-lg bg-field text-navy shadow-[0_1px_2px_rgba(0,0,0,.05)]"
          >
            <Icon name="menu" />
          </button>
          <span className="flex items-center gap-2 text-base font-bold text-navy">
            {/* eslint-disable-next-line @next/next/no-img-element -- a small static mark (temporary logo), nothing to optimise */}
            <img src="/brand-mark.png" alt="" width={28} height={28} className="h-7 w-7 rounded-md" />
            BMERC
          </span>
          <RoleBadge k={rk} className="hidden sm:inline-flex" />
        </div>
        <div className="flex items-center gap-4">
          <Link href="/account/password" title="Your account" className="flex items-center gap-2.5">
            <Avatar name={me.fullName} k={rk} />
            <span className="hidden leading-tight md:block">
              <span className="block text-sm font-bold text-ink">{me.fullName}</span>
              <span className="block max-w-[380px] truncate text-xs text-muted">
                {roleLabel(rk)} · {workplace(me)}
              </span>
            </span>
          </Link>
          <Link href="/account/password" className="hidden text-sm font-semibold text-info hover:underline xl:inline">
            Change password
          </Link>
          <button onClick={() => void logout()} className="flex items-center gap-1 text-sm font-semibold text-info hover:underline">
            <Icon name="logout" size={16} />
            Log out
          </button>
        </div>
      </header>

      <aside className={`fixed bottom-0 left-0 top-16 z-20 overflow-y-auto bg-white px-2 py-5 transition-[width] ${asideWidth}`}>
        <div className={`px-4 pb-3 text-[11px] font-bold uppercase tracking-[.04em] text-muted ${labelWhenExpanded}`}>{roleLabel(rk)} menu</div>
        {menu.map(({ group, items }, gi) => {
          const shown = items.filter(visible);
          if (!shown.length) return null;
          // A role with only one group (technicians, the platform owner) gets no group headings.
          const grouped = menu.filter((g) => g.items.some(visible)).length > 1;
          return (
            <div key={group} className={grouped && gi > 0 ? "mt-3 border-t border-line pt-3" : ""}>
              {grouped && <div className={`px-4 pb-1.5 text-[11px] font-semibold text-muted/80 ${labelWhenExpanded}`}>{group}</div>}
              {shown.map((i) => {
                const active = i.href === activeHref;
                return (
                  <Link
                    key={i.href}
                    href={i.href}
                    title={i.label}
                    aria-current={active ? "page" : undefined}
                    onClick={() => flipped && window.innerWidth < 1024 && setFlipped(false)}
                    className={`mb-1 flex h-11 items-center gap-2.5 rounded-lg text-sm ${linkPad} ${
                      active ? "bg-primary font-semibold text-white" : "text-muted hover:bg-field"
                    }`}
                  >
                    <span className="flex w-5 shrink-0 justify-center">
                      <Icon name={i.icon} />
                    </span>
                    <span className={`truncate ${whenExpanded}`}>{i.label}</span>
                    {i.badge && badgeCount(i.badge) > 0 && (
                      <span
                        aria-label={i.badge === "partNews" ? `${badgeCount(i.badge)} part requests answered` : i.badge === "support" ? `${badgeCount(i.badge)} unread conversations` : `${badgeCount(i.badge)} waiting`}
                        className={`ml-auto min-w-[22px] rounded-full px-1.5 text-center text-xs font-bold ${active ? "bg-white text-primary" : "bg-danger text-white"} ${whenExpanded}`}
                      >
                        {badgeCount(i.badge)}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </aside>

      <main className={`ml-0 sm:ml-[72px] min-h-screen pt-16 transition-[margin] ${mainMargin}`}>
        <div className="px-4 pb-12 pt-6 sm:px-6">
          <OfflineBanner />
          <QuotaBanner />
          {!!news.data?.length && <PartNews rows={news.data} />}
          {home && <Welcome me={me} />}
          {!menuPage && <BackLink pathname={pathname} home={homeHref} />}
          <FreshPage>{children}</FreshPage>
        </div>
      </main>
      {/* Company staff write to the BMERC team; the platform owner answers in Support inbox instead. */}
      {!me.isPlatformAdmin && me.companyId && <SupportChat />}
    </div>
  );
}

/** Shown while the browser has no internet: what is on screen stays, but nothing can be saved until it is back. */
function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  if (!offline) return null;
  return (
    <div role="alert" className="mb-4 rounded-lg bg-[#fde8e8] px-4 py-3 text-sm font-semibold text-danger">
      {OFFLINE_MESSAGE}
    </div>
  );
}

/** On the home page: who is signed in, their role and what that role does. Can be hidden until the next sign-in. */
function Welcome({ me }: { me: Me }) {
  const key = `${WELCOME_HIDDEN_PREFIX}${me.id}`;
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem(key) === "hidden";
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  const rk = roleKey(me);
  return (
    <div className="mb-5 flex items-center gap-4 rounded-xl bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,.05)]">
      <Avatar name={me.fullName} k={rk} size={48} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <b className="text-lg text-navy">Hello, {me.fullName}</b>
          <RoleBadge k={rk} />
        </div>
        <div className="mt-0.5 text-[13px] text-muted">
          {me.email} · {workplace(me)}
        </div>
        <div className="mt-1 text-[13px] text-ink">{roleDoes(rk)}</div>
      </div>
      <button
        aria-label="Hide"
        title="Hide until next sign-in"
        className="shrink-0 rounded-lg p-1.5 text-muted hover:bg-field"
        onClick={() => {
          try {
            sessionStorage.setItem(key, "hidden");
          } catch {
            /* private mode: hide for this page only */
          }
          setHidden(true);
        }}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

/** Prototype "Account suspended": the only page a suspended company sees, apart from its billing details. */
function Suspended({ name, isAdmin, logout }: { name: string; isAdmin: boolean; logout: () => Promise<void> }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-page p-4">
      <div className="w-full max-w-[520px] rounded-xl bg-white p-8 shadow-[0_1px_2px_rgba(0,0,0,.05)]">
        <div className="mb-3 text-base font-bold text-navy">BMERC</div>
        <h1 className="mb-1.5 text-2xl font-semibold text-navy">Account suspended</h1>
        <p className="mb-5 text-muted">
          The subscription for {name} is not active. Pay the outstanding invoice to continue using the system. Your data is kept and nothing has been deleted.
        </p>
        {isAdmin ? (
          <ButtonLink href="/subscription" className="w-full">
            View payment details
          </ButtonLink>
        ) : (
          <p className="text-sm text-muted">Ask your company admin to settle the invoice.</p>
        )}
        <button onClick={() => void logout()} className="mt-4 block w-full text-center font-semibold text-info hover:underline">
          Back to log in
        </button>
      </div>
    </div>
  );
}

/**
 * Monthly credit quota (decided 2026-11-24): a warning from 80%, and at 100% new jobs are blocked
 * (the API refuses them) until next month or an upgrade. Shown to whoever receives devices.
 */
function QuotaBanner() {
  const { can } = useSession();
  const pathname = usePathname();
  const show = can("company_admin", "site_manager", "head_technician");
  // Keyed on the page so the numbers refresh after receiving a device (the API ignores the extra parameter).
  const usage = useApi<Usage>(show ? `/company/usage?on=${encodeURIComponent(pathname)}` : null);
  const j = usage.data?.creditsThisMonth;
  if (!j || j.limit === null || j.limit === 0 || j.used < j.limit * 0.8) return null;
  const full = j.used >= j.limit;
  const pct = Math.round((j.used * 100) / j.limit);
  return (
    <div role="status" className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm font-medium ${full ? "bg-[#fde8e8] text-danger" : "bg-[#fef3c7] text-warn"}`}>
      <span>
        {full
          ? `Your plan's ${j.limit} credits for this month are used up. New devices cannot be received until next month or until you upgrade. Jobs already open carry on as normal.`
          : `You have used ${j.used} of ${j.limit} credits this month (${pct}%). At ${j.limit}, new devices cannot be received.`}
      </span>
      {can("company_admin") && (
        <ButtonLink href="/subscription" variant="secondary" className="h-9 bg-white">
          Upgrade plan
        </ButtonLink>
      )}
    </div>
  );
}

/**
 * "Your part request was answered": shown on every page to the person who asked until they press Got it
 * (or open that job's test page). Approvers get no notice for their own decisions.
 */
function PartNews({ rows }: { rows: PartRequestNews[] }) {
  const [busy, setBusy] = useState(false);
  const shown = rows.slice(0, 4);
  return (
    <div role="status" className="mb-4 rounded-lg bg-[#e8f1ff] px-4 py-3 text-sm text-navy">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <b>{rows.length === 1 ? "Your part request was answered" : `${rows.length} part requests answered`}</b>
          <ul className="mt-1 space-y-1">
            {shown.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-2">
                <span className={`font-bold ${r.status === "approved" ? "text-success" : "text-danger"}`}>{r.status === "approved" ? "✓ Given" : "✕ Rejected"}</span>
                <span>
                  {r.qty} {r.part.unit} · {r.part.name} for{" "}
                  <Link href={`/jobs/${r.job.id}/test`} className="font-semibold text-info hover:underline">
                    {r.job.number}
                  </Link>
                  {r.decidedBy && <span className="text-muted"> · by {r.decidedBy}</span>}
                  {r.status === "rejected" && r.decisionNote && <span> · “{r.decisionNote}”</span>}
                </span>
              </li>
            ))}
          </ul>
          {rows.length > shown.length && <div className="mt-1 text-xs text-muted">and {rows.length - shown.length} more</div>}
        </div>
        <Button
          variant="secondary"
          className="h-9 bg-white"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api("/part-requests/news/seen", { method: "POST", body: {} });
            } finally {
              setBusy(false);
            }
          }}
        >
          Got it
        </Button>
      </div>
    </div>
  );
}

/** Shown when a role opens a page that is not for them (the API refuses the data anyway). */
export function NoAccess() {
  return (
    <Card className="mx-auto mt-10 max-w-lg text-center">
      <h1 className="text-xl font-semibold text-navy">No access</h1>
      <p className="mt-2 text-muted">Your role cannot open this page. Ask your company admin if you need it.</p>
    </Card>
  );
}

// Pages that exist, so "Back" without browser history can fall back to the nearest real parent page.
const ROUTES = [
  "/account/password", "/board", "/customers", "/customers/[id]", "/dashboard", "/devices", "/devices/[id]", "/job-cards", "/jobs",
  "/jobs/[id]", "/miner-models", "/parts", "/parts/[id]", "/platform/audit", "/platform/companies", "/platform/companies/[id]", "/platform/health",
  "/platform/models", "/platform/payments", "/platform/pending", "/platform/plans", "/platform/quotas", "/platform/quotas/[id]",
  "/platform/reports", "/platform/revenue", "/platform/sites", "/platform/support", "/platform/transactions", "/repair-invoices/[id]", "/reports", "/scan", "/settings/company",
  "/setup", "/sites", "/sites/[id]", "/stock", "/stock/requests", "/stock/transfers", "/subscription", "/team", "/teams",
  "/technicians", "/technicians/[id]", "/users",
].map((r) => new RegExp(`^${r.replace(/\[id\]/g, "[^/]+")}$`));

/** The closest page above this one, e.g. /sites/123/edit -> /sites/123, /subscription/invoices/9 -> /subscription. */
function parentOf(pathname: string, home: string) {
  const parts = pathname.split("/").filter(Boolean);
  while (parts.length > 1) {
    parts.pop();
    const p = `/${parts.join("/")}`;
    if (ROUTES.some((r) => r.test(p))) return p;
  }
  return home;
}

// Counts page changes inside the app, so Back can use the browser history when there is some.
let visitedInApp = 0;

function BackLink({ pathname, home }: { pathname: string; home: string }) {
  const router = useRouter();
  useEffect(() => {
    visitedInApp += 1;
  }, [pathname]);
  return (
    <button
      type="button"
      onClick={() => (visitedInApp > 1 && window.history.length > 1 ? router.back() : router.push(parentOf(pathname, home)))}
      className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-info hover:underline print:hidden"
    >
      <Icon name="arrowLeft" size={16} aria-hidden />
      Back
    </button>
  );
}
