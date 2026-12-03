"use client";

import Link from "next/link";
import { useState } from "react";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/format";
import { usd } from "@/lib/platform";
import { Button, Card, ErrorState, Input, Loading, PageHeader, Table } from "@/components/ui";
import { Icon, type IconName } from "@/components/icons";
import { OwnerOnly } from "../owner-only";

// Money received (owner's request 2026-12-04, modelled on the TAAS "Revenue Sharing" page). BMERC has one owner,
// so nothing is split: plan invoices paid in a date range, before VAT, by period, payment method and plan.

type Group = "day" | "week" | "month";
interface Slice {
  name: string;
  cents: number;
  count: number;
}
interface Income {
  currency: string;
  from: string;
  to: string;
  netCents: number;
  taxCents: number;
  paidCount: number;
  awaiting: { cents: number; count: number; overdueCents: number; toConfirm: number };
  byMethod: Slice[];
  byPlan: Slice[];
  series: Array<{ label: string; from: string; netCents: number; taxCents: number; count: number }>;
  payments: Array<{
    id: string;
    number: string;
    company: { id: string; name: string };
    plan: string | null;
    method: string;
    paymentRef: string | null;
    netCents: number;
    taxCents: number;
    totalCents: number;
    paidAt: string;
  }>;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => iso(new Date());
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000));
const METHOD_COLOR: Record<string, string> = { Card: "#006398", USDT: "#047857", "Wire transfer": "#6d28d9", "Recorded by hand": "#b45309" };
const METHOD_ICON: Record<string, IconName> = { Card: "dollar", USDT: "lock", "Wire transfer": "building", "Recorded by hand": "pencil" };

export function RevenuePage() {
  return (
    <OwnerOnly>
      <RevenueView />
    </OwnerOnly>
  );
}

function RevenueView() {
  const [group, setGroup] = useState<Group>("month");
  const [from, setFrom] = useState(`${new Date().getUTCFullYear()}-01-01`);
  const [to, setTo] = useState(today());
  // What the numbers below are for; the date boxes only take effect on Apply.
  const [applied, setApplied] = useState({ group, from, to });
  const income = useApi<Income>(`/platform/income?from=${applied.from}&to=${applied.to}&group=${applied.group}`);

  const pickGroup = (g: Group) => {
    // Daily covers at most 3 months: start from 30 days ago when switching to it.
    const f = g === "day" && Date.parse(to) - Date.parse(from) > 92 * 86_400_000 ? daysAgo(30) : from;
    setGroup(g);
    setFrom(f);
    setApplied({ group: g, from: f, to });
  };

  return (
    <>
      <PageHeader title="Revenue" subtitle="Money received from plan payments. Amounts before VAT; VAT is shown apart because it is owed as tax" />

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
          <Input aria-label="From" type="date" className="h-10 w-[160px]" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <span className="text-sm text-muted">to</span>
          <Input aria-label="To" type="date" className="h-10 w-[160px]" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} />
          <Button className="h-10" icon="refresh" onClick={() => setApplied({ group, from, to })}>
            Apply
          </Button>
        </div>
        {income.data && (
          <span className="ml-auto text-sm text-muted">
            Showing <b className="text-ink">{fmtDate(income.data.from)} – {fmtDate(new Date(Date.parse(income.data.to) - 86_400_000).toISOString())}</b> · {income.data.series.length}{" "}
            {applied.group === "day" ? "days" : applied.group === "week" ? "weeks" : "months"}
          </span>
        )}
      </Card>

      {income.error ? (
        <ErrorState error={income.error} onRetry={income.reload} />
      ) : !income.data ? (
        <Loading />
      ) : (
        <IncomeView d={income.data} />
      )}
    </>
  );
}

function IncomeView({ d }: { d: Income }) {
  const max = Math.max(1, ...d.series.map((s) => s.netCents));
  return (
    <>
      <div className="grid overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(0,0,0,.05)] md:grid-cols-2">
        <Stat dot="#006398" label="Received · before VAT" value={usd(d.netCents)} caption={`${d.paidCount} paid invoice${d.paidCount === 1 ? "" : "s"} in this range`} />
        <Stat dot="#6b7280" label="VAT collected · not income" value={usd(d.taxCents)} caption="Charged on top of plan prices by company country; owed as tax" border />
        <Stat
          dot="#b91c1c"
          label="Awaiting payment · now"
          value={usd(d.awaiting.cents)}
          caption={
            <>
              {d.awaiting.count} unpaid invoice{d.awaiting.count === 1 ? "" : "s"} · {usd(d.awaiting.overdueCents)} overdue
              {d.awaiting.toConfirm > 0 && (
                <>
                  {" · "}
                  <Link href="/platform/pending" className="font-semibold text-info hover:underline">
                    {d.awaiting.toConfirm} to confirm
                  </Link>
                </>
              )}
            </>
          }
          top
        />
        <Stat dot="#047857" label="Received · with VAT" value={usd(d.netCents + d.taxCents)} caption="What came in, VAT included" top border />
        <div className="border-t border-line px-6 py-4 md:col-span-2">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Payment methods</span>
            <div className="flex h-2.5 min-w-[200px] flex-1 overflow-hidden rounded-full bg-soft">
              {d.byMethod.map((m) => (
                <span key={m.name} style={{ width: `${(m.cents * 100) / Math.max(1, d.netCents)}%`, background: METHOD_COLOR[m.name] ?? "#6b7280" }} />
              ))}
            </div>
            {d.byMethod.length === 0 && <span className="text-sm text-muted">No payments in this range</span>}
            {d.byMethod.map((m) => (
              <span key={m.name} className="flex items-center gap-1.5 text-sm">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: METHOD_COLOR[m.name] ?? "#6b7280" }} />
                <b className="text-ink">{m.name}</b>
                <span className="text-muted">{Math.round((m.cents * 100) / Math.max(1, d.netCents))}%</span>
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card>
          <b className="text-base">Received by period</b>
          <p className="mt-1 text-xs text-muted">Before VAT, by payment date</p>
          <div className="mt-4 flex h-[200px] items-end gap-1.5 overflow-x-auto" role="img" aria-label="Money received per period">
            {d.series.map((s) => (
              <div key={s.from} className="flex h-full min-w-[22px] flex-1 flex-col items-center justify-end gap-1">
                <div
                  className="w-full rounded-t-md bg-info/85 transition-colors hover:bg-info"
                  style={{ height: `${Math.max(s.netCents ? 3 : 0, (s.netCents / max) * 100)}%` }}
                  title={`${s.label}: ${usd(s.netCents)} (${s.count} paid)`}
                />
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex gap-1.5 overflow-hidden text-[10px] text-muted">
            {d.series.map((s, i) => (
              <span key={s.from} className="min-w-[22px] flex-1 truncate text-center">
                {d.series.length <= 14 || i % Math.ceil(d.series.length / 12) === 0 ? s.label.replace("Week of ", "") : ""}
              </span>
            ))}
          </div>
        </Card>
        <Card>
          <b className="text-base">By plan</b>
          <div className="mt-3 flex flex-col gap-3">
            {d.byPlan.length === 0 && <p className="text-sm text-muted">No payments in this range.</p>}
            {d.byPlan.map((p) => (
              <div key={p.name}>
                <div className="flex justify-between text-sm">
                  <b className="text-ink">{p.name}</b>
                  <span>
                    {usd(p.cents)} <span className="text-muted">· {p.count} paid</span>
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-soft">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(p.cents * 100) / Math.max(1, d.netCents)}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
            {d.byMethod.map((m) => (
              <div key={m.name} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#e6f0f8] text-info">
                    <Icon name={METHOD_ICON[m.name] ?? "dollar"} size={15} />
                  </span>
                  {m.name}
                </span>
                <span>
                  {usd(m.cents)} <span className="text-muted">· {m.count}</span>
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <b className="mb-3 mt-6 block text-base">By period</b>
      <Table
        rows={[...d.series].reverse()}
        rowKey={(s) => s.from}
        empty="Nothing in this range"
        columns={[
          { header: "Period", cell: (s) => s.label },
          { header: "Paid invoices", cell: (s) => s.count },
          { header: "Before VAT", emphasis: true, cell: (s) => usd(s.netCents) },
          { header: "VAT", cell: (s) => usd(s.taxCents) },
          { header: "With VAT", cell: (s) => usd(s.netCents + s.taxCents) },
        ]}
      />

      <b className="mb-3 mt-6 block text-base">Payments received</b>
      <Table
        rows={d.payments}
        rowKey={(p) => p.id}
        empty="No payments in this range"
        columns={[
          { header: "Paid", className: "whitespace-nowrap", cell: (p) => fmtDate(p.paidAt) },
          { header: "Invoice", className: "whitespace-nowrap", cell: (p) => p.number },
          {
            header: "Company",
            cell: (p) => (
              <Link className="font-semibold text-info hover:underline" href={`/platform/companies/${p.company.id}`}>
                {p.company.name}
              </Link>
            ),
          },
          { header: "Plan", cell: (p) => p.plan ?? "—" },
          { header: "Method", cell: (p) => <span title={p.paymentRef ?? undefined}>{p.method}</span> },
          { header: "Before VAT", emphasis: true, cell: (p) => usd(p.netCents) },
          { header: "VAT", cell: (p) => usd(p.taxCents) },
          { header: "Total", cell: (p) => usd(p.totalCents) },
        ]}
      />
      {d.payments.length === 200 && <p className="mt-2 text-xs text-muted">Showing the latest 200 payments. Narrow the dates to see older ones.</p>}
    </>
  );
}

function Stat({ dot, label, value, caption, border, top }: { dot: string; label: string; value: string; caption: React.ReactNode; border?: boolean; top?: boolean }) {
  return (
    <div className={`px-6 py-5 ${border ? "md:border-l md:border-line" : ""} ${top ? "border-t border-line" : ""}`}>
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
        <span className="h-2 w-2 rounded-full" style={{ background: dot }} />
        {label}
      </div>
      <div className="mt-2 text-[32px] font-bold leading-tight text-navy">{value}</div>
      <div className="mt-1 text-[13px] text-muted">{caption}</div>
    </div>
  );
}
