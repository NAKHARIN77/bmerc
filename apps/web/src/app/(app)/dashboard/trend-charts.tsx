"use client";

import { useState } from "react";
import { useApi } from "@/lib/use-api";
import { usd } from "@/lib/platform";
import { Card } from "@/components/ui";

// Platform dashboard trends (owner's request 2026-12-04): four small charts over the last 6 or 12 months.
// Colours: one validated categorical order (blue, orange, purple, green); a single series uses blue.
const SERIES = ["#006398", "#d97706", "#7c3aed", "#0f9d58"] as const;
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const monthLabel = (m: string) => MONTH.format(new Date(`${m}-01T00:00:00Z`));

interface Trends {
  currency: string;
  months: Array<{ month: string; revenueCents: number; newCompanies: number; jobsReceived: number; jobsCompleted: number }>;
  plans: Array<{ name: string; companies: number }>;
}

export function TrendCharts() {
  const [months, setMonths] = useState<6 | 12>(6);
  const t = useApi<Trends>(`/platform/trends?months=${months}`);
  const d = t.data;
  return (
    <section className="mt-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <b className="text-base">Trends</b>
        <div role="tablist" aria-label="Period" className="flex rounded-lg bg-white p-1 shadow-[0_1px_2px_rgba(0,0,0,.05)]">
          {([6, 12] as const).map((n) => (
            <button
              key={n}
              role="tab"
              aria-selected={months === n}
              onClick={() => setMonths(n)}
              className={`h-8 rounded-md px-3 text-sm font-semibold outline-none ${months === n ? "bg-primary text-white" : "text-navy hover:bg-field"}`}
            >
              {n} months
            </button>
          ))}
        </div>
      </div>
      {!d ? (
        <Card className="text-sm text-muted">{t.error ? "Could not load the charts." : "Loading…"}</Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard title="Money received" note="Paid plan invoices, before VAT" total={usd(d.months.reduce((a, m) => a + m.revenueCents, 0))}>
            <Bars labels={d.months.map((m) => monthLabel(m.month))} series={[{ name: "Received", color: SERIES[0], values: d.months.map((m) => m.revenueCents) }]} format={(v) => usd(v)} />
          </ChartCard>
          <ChartCard title="New companies" note="Companies that signed up" total={`${d.months.reduce((a, m) => a + m.newCompanies, 0)} in all`}>
            <Bars labels={d.months.map((m) => monthLabel(m.month))} series={[{ name: "New companies", color: SERIES[0], values: d.months.map((m) => m.newCompanies) }]} format={String} />
          </ChartCard>
          <ChartCard title="Repair jobs, all companies" note="Counts only; the jobs themselves stay private">
            <Bars
              labels={d.months.map((m) => monthLabel(m.month))}
              series={[
                { name: "Received", color: SERIES[0], values: d.months.map((m) => m.jobsReceived) },
                { name: "Passed QC", color: SERIES[1], values: d.months.map((m) => m.jobsCompleted) },
              ]}
              format={String}
            />
          </ChartCard>
          <ChartCard title="Companies by plan" note="Active and suspended companies now">
            <Donut slices={d.plans.map((p, i) => ({ name: p.name, value: p.companies, color: SERIES[i % SERIES.length] }))} />
          </ChartCard>
        </div>
      )}
    </section>
  );
}

export function ChartCard({ title, note, total, children }: { title: string; note: string; total?: string; children: React.ReactNode }) {
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <b className="text-[15px] text-ink">{title}</b>
          <p className="text-xs text-muted">{note}</p>
        </div>
        {total && <span className="text-sm font-semibold text-navy">{total}</span>}
      </div>
      <div className="mt-4">{children}</div>
    </Card>
  );
}

/** Vertical bars (grouped when there are two series), with a hover tooltip and a legend for two series. */
export function Bars({ labels, series, format }: { labels: string[]; series: Array<{ name: string; color: string; values: number[] }>; format: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  // About eight labels at most under the bars, so they never run into each other.
  const step = Math.max(1, Math.ceil(labels.length / 8));
  return (
    <div>
      {series.length > 1 && (
        <div className="mb-2 flex gap-4 text-xs text-muted">
          {series.map((s) => (
            <span key={s.name} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      <div className="relative flex h-[160px] items-end gap-1.5 border-b border-line" onMouseLeave={() => setHover(null)}>
        {labels.map((label, i) => (
          <div
            key={label + i}
            className={`relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-t-md ${hover === i ? "bg-field" : ""}`}
            onMouseEnter={() => setHover(i)}
            role="img"
            aria-label={`${label}: ${series.map((s) => `${s.name} ${format(s.values[i])}`).join(", ")}`}
          >
            {series.map((s) => (
              <span
                key={s.name}
                className="w-full max-w-[22px] rounded-t"
                style={{ height: `${s.values[i] ? Math.max(3, (s.values[i] / max) * 100) : 0}%`, background: s.color }}
              />
            ))}
            {hover === i && (
              <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-lg bg-navy px-2.5 py-1.5 text-xs text-white shadow-lg">
                <b className="block">{label}</b>
                {series.map((s) => (
                  <span key={s.name} className="block">
                    {series.length > 1 ? `${s.name}: ` : ""}
                    {format(s.values[i])}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5 text-[11px] text-muted">
        {labels.map((label, i) => (
          <span key={label + i} className="relative h-4 flex-1">
            {(labels.length - 1 - i) % step === 0 && (
              <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{label.replace("Week of ", "")}</span>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A ring with each slice's name, count and share beside it. */
export function Donut({ slices }: { slices: Array<{ name: string; value: number; color: string }> }) {
  const total = slices.reduce((a, s) => a + s.value, 0);
  if (!total) return <p className="text-sm text-muted">No companies yet.</p>;
  // Each slice starts where the ones before it end.
  const ends = slices.map((_, i) => slices.slice(0, i + 1).reduce((a, x) => a + x.value, 0));
  const stops = slices.map((s, i) => `${s.color} ${((ends[i] - s.value) / total) * 100}% ${(ends[i] / total) * 100}%`).join(", ");
  return (
    <div className="flex flex-wrap items-center gap-6">
      <div className="relative h-[140px] w-[140px] flex-none rounded-full" style={{ background: `conic-gradient(${stops})` }} role="img" aria-label={slices.map((s) => `${s.name} ${s.value}`).join(", ")}>
        <div className="absolute inset-[22px] flex flex-col items-center justify-center rounded-full bg-white">
          <b className="text-2xl text-navy">{total}</b>
          <span className="text-xs text-muted">companies</span>
        </div>
      </div>
      <ul className="flex min-w-[160px] flex-1 flex-col gap-2 text-sm">
        {slices.map((s) => (
          <li key={s.name} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
              <span className="text-ink">{s.name}</span>
            </span>
            <span className="text-muted">
              <b className="text-ink">{s.value}</b> · {Math.round((s.value * 100) / total)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
