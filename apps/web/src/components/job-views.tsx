"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/session";

// The same jobs, looked at three ways. They sit under one menu item ("Jobs") instead of separate pages
// with three different names: "Jobs", "Technician Bench Board" and "Technician job cards" (2026-12-06).
const VIEWS = [
  { href: "/jobs", label: "List", hint: "Search and filter every job" },
  { href: "/board", label: "Board", hint: "Move jobs from stage to stage" },
  { href: "/job-cards", label: "By technician", hint: "Who holds which jobs, and jobs waiting for a technician", office: true },
] as const;

export const JOB_VIEW_PATHS: readonly string[] = VIEWS.map((v) => v.href);

/** Tabs at the top of the three job pages. "By technician" is for the people who hand out work. */
export function JobViews() {
  const pathname = usePathname();
  const { can } = useSession();
  const office = can("company_admin", "site_manager", "head_technician");
  return (
    <nav aria-label="Ways to see jobs" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
      {VIEWS.filter((v) => !("office" in v) || office).map((v) => {
        const on = pathname === v.href;
        return (
          <Link
            key={v.href}
            href={v.href}
            title={v.hint}
            aria-current={on ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${on ? "border-primary text-navy" : "border-transparent text-muted hover:text-navy"}`}
          >
            {v.label}
          </Link>
        );
      })}
    </nav>
  );
}
