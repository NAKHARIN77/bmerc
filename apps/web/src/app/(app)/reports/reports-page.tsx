"use client";

import { useState } from "react";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import { fmtDate } from "@/lib/format";
import { NoAccess } from "@/components/app-shell";
import { Button, Card, ErrorState, Input, Kpi, Loading, PageHeader, Table } from "@/components/ui";
import { Bars, ChartCard } from "../dashboard/trend-charts";

// Company Reports (rebuilt 2026-12-04, same layout as the platform owner's): pick a date range and grouping; see
// jobs received, passed QC and returned, turnaround, money collected on repair invoices (admins and site managers),
// jobs per technician and parts used per site; download it all as CSV.

export type Period = "day" | "week" | "month";
/** Kept for the older per-report pages (/reports/[kind]). */
export const PERIODS: Array<{ value: Period; label: string }> = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

interface Overview {
  from: string;
  to: string;
  currency: string;
  totals: {
    received: number;
    passedQc: number;
    returned: number;
    avgDays: number | null;
    partsUsed: number;
    moneyCents: number | null;
    openNow: { todo: number; inRepair: number; waitingParts: number };
  };
  series: Array<{ label: string; from: string; received: number; passedQc: number; returned: number; avgDays: number | null; partsUsed: number; moneyCents: number | null }>;
  technicians: Array<{ name: string; passedQc: number; open: number }>;
  parts: Array<{ site: string; part: string; sku: string; unit: string; used: number }>;
}

const SERIES = ["#006398", "#d97706", "#7c3aed", "#0f9d58"] as const;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => iso(new Date());
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000));
const WORD: Record<Period, string> = { day: "days", week: "weeks", month: "months" };

export function ReportsPage() {
  const { can } = useSession();
  const allowed = can("company_admin", "site_manager", "head_technician");
  const [group, setGroup] = useState<Period>("month");
  const [from, setFrom] = useState(`${new Date().getUTCFullYear()}-01-01`);
  const [to, setTo] = useState(today());
  const [applied, setApplied] = useState({ group, from, to });
  const r = useApi<Overview>(allowed ? `/reports/overview?from=${applied.from}&to=${applied.to}&group=${applied.group}` : null);
  if (!allowed) return <NoAccess />;

  const pickGroup = (g: Period) => {
    const f = g === "day" && Date.parse(to) - Date.parse(from) > 92 * 86_400_000 ? daysAgo(30) : from;
    setGroup(g);
    setFrom(f);
    setApplied({ group: g, from: f, to });
  };
  const quick = (f: string, g: Period) => {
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
        subtitle="Repair work, turnaround, money, technicians and parts for any period"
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
            ] as Array<[string, string, Period]>
          ).map(([label, f, g]) => (
            <button key={label} type="button" onClick={() => quick(f, g)} className="rounded-full bg-field px-3 py-1.5 font-semibold text-navy outline-none hover:bg-soft">
              {label}
            </button>
          ))}
        </div>
      </Card>
      {r.error ? <ErrorState error={r.error} onRetry={r.reload} /> : !r.data ? <Loading /> : <OverviewView d={r.data} group={applied.group} />}
    </>
  );
}

function OverviewView({ d, group }: { d: Overview; group: Period }) {
  const money = (c: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: d.currency, maximumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);
  const labels = d.series.map((s) => s.label);
  const seesMoney = d.totals.moneyCents !== null;
  const o = d.totals.openNow;
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        Showing{" "}
        <b className="text-ink">
          {fmtDate(d.from)} – {fmtDate(new Date(Date.parse(d.to) - 86_400_000).toISOString())} · {d.series.length} {WORD[group]}
        </b>
      </p>
      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Jobs received" value={d.totals.received} caption="Devices that came in" icon="clipboard" />
        <Kpi label="Passed QC" value={d.totals.passedQc} caption={`${d.totals.returned} returned to customers`} tone="success" icon="check" />
        <Kpi label="Average turnaround" value={d.totals.avgDays === null ? "—" : `${d.totals.avgDays} days`} caption="From intake to return, for jobs returned" tone="info" icon="history" />
        {seesMoney ? (
          <Kpi label="Money collected" value={money(d.totals.moneyCents!)} caption="Payments recorded on repair invoices" tone="success" icon="dollar" />
        ) : (
          <Kpi label="Parts used" value={d.totals.partsUsed} caption="Taken from stock into jobs" tone="warn" icon="box" />
        )}
      </div>
      <Card className="mb-4 flex flex-wrap items-center gap-x-8 gap-y-2 !py-3.5 text-sm">
        <b className="text-ink">Open right now</b>
        <span>
          To Do: <b>{o.todo}</b>
        </span>
        <span>
          In Repair: <b>{o.inRepair}</b>
        </span>
        <span>
          Waiting for Parts: <b>{o.waitingParts}</b>
        </span>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Jobs received and passed QC" note="Per period">
          <Bars
            labels={labels}
            series={[
              { name: "Received", color: SERIES[0], values: d.series.map((s) => s.received) },
              { name: "Passed QC", color: SERIES[1], values: d.series.map((s) => s.passedQc) },
            ]}
            format={String}
          />
        </ChartCard>
        <ChartCard title="Average turnaround" note="Days from intake to return, for jobs returned in each period" total={d.totals.avgDays === null ? undefined : `${d.totals.avgDays} days overall`}>
          <Bars labels={labels} series={[{ name: "Days", color: SERIES[0], values: d.series.map((s) => s.avgDays ?? 0) }]} format={(v) => (v ? `${v} days` : "No returns")} />
        </ChartCard>
        {seesMoney && (
          <ChartCard title="Money collected" note="Payments recorded on repair invoices" total={money(d.totals.moneyCents!)}>
            <Bars labels={labels} series={[{ name: "Collected", color: SERIES[3], values: d.series.map((s) => s.moneyCents ?? 0) }]} format={money} />
          </ChartCard>
        )}
        <ChartCard title="Parts used" note="Taken from stock into jobs, minus parts returned" total={`${d.totals.partsUsed} in all`}>
          <Bars labels={labels} series={[{ name: "Parts used", color: SERIES[2], values: d.series.map((s) => s.partsUsed) }]} format={String} />
        </ChartCard>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <div>
          <b className="mb-3 block text-base">Jobs by technician</b>
          <Table
            variant="table"
            rows={d.technicians}
            rowKey={(t) => t.name}
            empty="No jobs assigned in this period"
            columns={[
              { header: "Technician", cell: (t) => <b className="text-ink">{t.name}</b> },
              { header: "Passed QC in period", cell: (t) => t.passedQc },
              { header: "Open now", cell: (t) => t.open },
            ]}
          />
        </div>
        <div>
          <b className="mb-3 block text-base">Parts used by site</b>
          <Table
            variant="table"
            rows={d.parts.slice(0, 15)}
            rowKey={(p) => `${p.site}:${p.sku}`}
            empty="No parts used in this period"
            columns={[
              { header: "Site", cell: (p) => p.site },
              { header: "Part", cell: (p) => <b className="text-ink">{p.part}</b> },
              { header: "SKU", className: "text-sm text-muted", cell: (p) => p.sku },
              { header: "Used", className: "whitespace-nowrap font-semibold text-navy", cell: (p) => `${p.used} ${p.unit}` },
            ]}
          />
          {d.parts.length > 15 && <p className="mt-2 text-xs text-muted">Showing the 15 used most. The CSV has all of them.</p>}
        </div>
      </div>
    </>
  );
}

/** The report as a CSV file, one section per table, readable in Excel. */
function downloadCsv(d: Overview, applied: { group: Period; from: string; to: string }) {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const amt = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));
  const seesMoney = d.totals.moneyCents !== null;
  const head = ["Period", "Jobs received", "Passed QC", "Returned", "Average days", "Parts used", ...(seesMoney ? [`Money collected (${d.currency})`] : [])];
  const lines: Array<Array<string | number>> = [
    ["Repair center report", `${applied.from} to ${applied.to}`, `by ${applied.group}`],
    [],
    head,
    ...d.series.map((s) => [s.label, s.received, s.passedQc, s.returned, s.avgDays ?? "", s.partsUsed, ...(seesMoney ? [amt(s.moneyCents)] : [])]),
    ["Total", d.totals.received, d.totals.passedQc, d.totals.returned, d.totals.avgDays ?? "", d.totals.partsUsed, ...(seesMoney ? [amt(d.totals.moneyCents)] : [])],
    [],
    ["Technician", "Passed QC in period", "Open now"],
    ...d.technicians.map((t) => [t.name, t.passedQc, t.open]),
    [],
    ["Site", "Part", "SKU", "Used", "Unit"],
    ...d.parts.map((p) => [p.site, p.part, p.sku, p.used, p.unit]),
  ];
  const blob = new Blob(["﻿" + lines.map((l) => l.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `repair-report-${applied.from}-to-${applied.to}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
