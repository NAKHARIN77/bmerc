"use client";

import Link from "next/link";
import { useState } from "react";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/format";
import { usd } from "@/lib/platform";
import { Button, Card, Chip, ErrorState, Input, Kpi, Loading, PageHeader, Table } from "@/components/ui";
import { Bars, ChartCard, Donut } from "../../dashboard/trend-charts";
import { OwnerOnly } from "../owner-only";

// Platform Reports (rebuilt 2026-12-04): pick a date range and grouping; see new companies, repair jobs across all
// companies (counts only) and money received, where the platform stands today, and download it all as CSV.

type Group = "day" | "week" | "month";
interface Report {
  currency: string;
  from: string;
  to: string;
  totals: { newCompanies: number; jobsReceived: number; jobsCompleted: number; revenueCents: number };
  today: { companies: number; active: number; paying: number; monthlyCents: number };
  series: Array<{ label: string; from: string; newCompanies: number; jobsReceived: number; jobsCompleted: number; revenueCents: number }>;
  byPlan: Array<{ plan: string; priceCents: number; forSale: boolean; companies: number; active: number; monthlyCents: number }>;
  newCompanies: Array<{ id: string; name: string; country: string | null; status: "active" | "suspended" | "closed"; plan: string | null; createdAt: string }>;
}

const SERIES = ["#006398", "#d97706", "#7c3aed", "#0f9d58"] as const;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => iso(new Date());
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000));
const GROUP_WORD: Record<Group, string> = { day: "days", week: "weeks", month: "months" };

export function ReportsPage() {
  return (
    <OwnerOnly>
      <ReportsView />
    </OwnerOnly>
  );
}

function ReportsView() {
  const [group, setGroup] = useState<Group>("month");
  const [from, setFrom] = useState(`${new Date().getUTCFullYear()}-01-01`);
  const [to, setTo] = useState(today());
  const [applied, setApplied] = useState({ group, from, to });
  const r = useApi<Report>(`/platform/report?from=${applied.from}&to=${applied.to}&group=${applied.group}`);

  const pickGroup = (g: Group) => {
    const f = g === "day" && Date.parse(to) - Date.parse(from) > 92 * 86_400_000 ? daysAgo(30) : from;
    setGroup(g);
    setFrom(f);
    setApplied({ group: g, from: f, to });
  };
  const quick = (f: string, g: Group) => {
    const t = today();
    setGroup(g);
    setFrom(f);
    setTo(t);
    setApplied({ group: g, from: f, to: t });
  };

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Companies, repair work and money across the platform, for any period"
        actions={
          <Button variant="secondary" icon="download" disabled={!r.data} onClick={() => r.data && downloadCsv(r.data, applied)}>
            Download CSV
          </Button>
        }
      />

      <Card className="mb-4 flex flex-wrap items-center gap-3 !py-3.5">
        <div role="tablist" aria-label="Group by" className="flex rounded-lg bg-field p-1">
          {(
            [
              ["day", "Daily"],
              ["week", "Weekly"],
              ["month", "Monthly"],
            ] as const
          ).map(([g, label]) => (
            <button
              key={g}
              role="tab"
              aria-selected={group === g}
              onClick={() => pickGroup(g)}
              className={`h-9 rounded-md px-4 text-sm font-semibold outline-none transition-colors ${group === g ? "bg-primary text-white" : "text-navy hover:bg-soft"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Input aria-label="From" type="date" className="h-10 !w-[160px]" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <span className="text-sm text-muted">to</span>
          <Input aria-label="To" type="date" className="h-10 !w-[160px]" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} />
          <Button className="h-10" icon="refresh" onClick={() => setApplied({ group, from, to })}>
            Apply
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              ["Last 30 days", daysAgo(29), "day"],
              ["Last 3 months", daysAgo(89), "week"],
              ["This year", `${new Date().getUTCFullYear()}-01-01`, "month"],
            ] as Array<[string, string, Group]>
          ).map(([label, f, g]) => (
            <button key={label} type="button" onClick={() => quick(f, g)} className="rounded-full bg-field px-3 py-1.5 font-semibold text-navy outline-none hover:bg-soft">
              {label}
            </button>
          ))}
        </div>
      </Card>

      {r.error ? (
        <ErrorState error={r.error} onRetry={r.reload} />
      ) : !r.data ? (
        <Loading />
      ) : (
        <ReportView d={r.data} group={applied.group} />
      )}
    </>
  );
}

function ReportView({ d, group }: { d: Report; group: Group }) {
  const [allNew, setAllNew] = useState(false);
  const labels = d.series.map((s) => s.label);
  const showing = `${fmtDate(d.from)} – ${fmtDate(new Date(Date.parse(d.to) - 86_400_000).toISOString())} · ${d.series.length} ${GROUP_WORD[group]}`;
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        Showing <b className="text-ink">{showing}</b>
      </p>
      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="New companies" value={d.totals.newCompanies} caption="Signed up in this period" icon="building" />
        <Kpi label="Repair jobs received" value={d.totals.jobsReceived} caption={`${d.totals.jobsCompleted} passed QC · all companies`} tone="info" icon="wrench" />
        <Kpi label="Money received" value={usd(d.totals.revenueCents)} caption="Paid plan invoices, before VAT" tone="success" icon="dollar" />
        <Kpi label="Billed per month now" value={usd(d.today.monthlyCents)} caption={`${d.today.paying} paying of ${d.today.active} active companies`} tone="navy" icon="chart" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="New companies" note="Companies that signed up, per period" total={`${d.totals.newCompanies} in all`}>
          <Bars labels={labels} series={[{ name: "New companies", color: SERIES[0], values: d.series.map((s) => s.newCompanies) }]} format={String} />
        </ChartCard>
        <ChartCard title="Repair jobs, all companies" note="Counts only; the jobs themselves stay private">
          <Bars
            labels={labels}
            series={[
              { name: "Received", color: SERIES[0], values: d.series.map((s) => s.jobsReceived) },
              { name: "Passed QC", color: SERIES[1], values: d.series.map((s) => s.jobsCompleted) },
            ]}
            format={String}
          />
        </ChartCard>
        <ChartCard title="Money received" note="Paid plan invoices, before VAT" total={usd(d.totals.revenueCents)}>
          <Bars labels={labels} series={[{ name: "Received", color: SERIES[0], values: d.series.map((s) => s.revenueCents) }]} format={(v) => usd(v)} />
          <Link href="/platform/revenue" className="mt-3 inline-block text-sm font-semibold text-info hover:underline">
            Open Revenue for payment methods and each payment →
          </Link>
        </ChartCard>
        <ChartCard title="Companies by plan" note="Today; the monthly amount counts active companies only">
          <Donut slices={d.byPlan.filter((p) => p.companies > 0).map((p, i) => ({ name: p.plan, value: p.companies, color: SERIES[i % SERIES.length] }))} />
        </ChartCard>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <div>
          <b className="mb-3 block text-base">Plans today</b>
          <Table
            variant="table"
            rows={d.byPlan}
            rowKey={(p) => p.plan}
            columns={[
              {
                header: "Plan",
                cell: (p) => (
                  <span className="flex items-center gap-2">
                    <b className="text-ink">{p.plan}</b>
                    {!p.forSale && <Chip tone="neutral">Hidden</Chip>}
                  </span>
                ),
              },
              { header: "Price", className: "whitespace-nowrap", cell: (p) => `${usd(p.priceCents)} / mo` },
              { header: "Companies", cell: (p) => p.companies },
              { header: "Active", cell: (p) => p.active },
              { header: "Billed per month", className: "whitespace-nowrap font-semibold text-navy", cell: (p) => usd(p.monthlyCents) },
            ]}
          />
        </div>
        <div>
          <b className="mb-3 block text-base">New companies in this period</b>
          <Table
            variant="table"
            rows={allNew ? d.newCompanies : d.newCompanies.slice(0, 8)}
            rowKey={(c) => c.id}
            empty="No company signed up in this period"
            columns={[
              { header: "Signed up", className: "whitespace-nowrap text-sm", cell: (c) => fmtDate(c.createdAt) },
              {
                header: "Company",
                cell: (c) => (
                  <Link href={`/platform/companies/${c.id}`} className="font-semibold text-info hover:underline">
                    {c.name}
                  </Link>
                ),
              },
              { header: "Plan", cell: (c) => c.plan ?? "—" },
              {
                header: "Status",
                cell: (c) => (c.status === "active" ? <Chip tone="success">Active</Chip> : c.status === "suspended" ? <Chip tone="danger">Suspended</Chip> : <Chip tone="neutral">Closed</Chip>),
              },
            ]}
          />
          {d.newCompanies.length > 8 && (
            <button type="button" onClick={() => setAllNew((v) => !v)} className="mt-3 text-sm font-semibold text-info outline-none hover:underline">
              {allNew ? "Show less" : `Show all (${d.newCompanies.length})`}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** The report as a CSV file: one section per table, readable in Excel. */
function downloadCsv(d: Report, applied: { group: Group; from: string; to: string }) {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const money = (c: number) => (c / 100).toFixed(2);
  const lines: Array<Array<string | number>> = [
    ["BMERC platform report", `${applied.from} to ${applied.to}`, `by ${applied.group}`],
    [],
    ["Period", "New companies", "Repair jobs received", "Repair jobs passed QC", "Money received before VAT (USD)"],
    ...d.series.map((s) => [s.label, s.newCompanies, s.jobsReceived, s.jobsCompleted, money(s.revenueCents)]),
    ["Total", d.totals.newCompanies, d.totals.jobsReceived, d.totals.jobsCompleted, money(d.totals.revenueCents)],
    [],
    ["Plan", "Price per month (USD)", "Companies", "Active", "Billed per month (USD)"],
    ...d.byPlan.map((p) => [p.plan, money(p.priceCents), p.companies, p.active, money(p.monthlyCents)]),
    [],
    ["Signed up", "New company", "Country", "Plan", "Status"],
    ...d.newCompanies.map((c) => [c.createdAt.slice(0, 10), c.name, c.country ?? "", c.plan ?? "", c.status]),
  ];
  // BOM first, so Excel opens the file as UTF-8.
  const blob = new Blob(["﻿" + lines.map((l) => l.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `bmerc-report-${applied.from}-to-${applied.to}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
