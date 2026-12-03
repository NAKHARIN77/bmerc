"use client";

import Link from "next/link";
import { useState } from "react";
import { useApi } from "@/lib/use-api";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { qs, useDebounced } from "@/lib/use-debounced";
import { usd, type PlatformInvoice } from "@/lib/platform";
import type { Page } from "@/lib/types";
import { ButtonLink, Chip, ErrorState, Loading, PageHeader, Pager, Pills, SearchBar, Table } from "@/components/ui";
import { Icon, type IconName } from "@/components/icons";
import { OwnerOnly } from "../owner-only";

// Transactions (owner's request 2026-12-04, modelled on the TAAS "Transactions" page): how each plan invoice was
// paid, and every payment slip companies sent (USDT and wire transfer).

type Filter = "all" | "open" | "overdue" | "paid" | "void";
type Tab = "invoices" | "slips";

interface Slip {
  id: string;
  method: string;
  network: string;
  address: string;
  txid: string | null;
  fileName: string;
  createdAt: string;
  status: "waiting" | "confirmed" | "rejected" | "cancelled";
  by: string | null;
  url: string;
  invoice: { id: string; number: string; totalCents: number; currency: string; paidAt: string | null };
  company: { id: string; name: string };
}

const METHOD: Record<string, { label: string; icon: IconName; color: string }> = {
  card: { label: "Card (Stripe)", icon: "dollar", color: "text-info" },
  usdt: { label: "USDT", icon: "lock", color: "text-success" },
  wire: { label: "Wire transfer", icon: "building", color: "text-[#6d28d9]" },
  paypal: { label: "PayPal", icon: "dollar", color: "text-info" },
  hand: { label: "Recorded by hand", icon: "pencil", color: "text-warn" },
};

/** "Card (Stripe) · pi_123" → card + "pi_123"; "USDT (TRC20 (Tron)) · TX ab" → usdt + "TRC20 (Tron) · TX ab". */
function splitRef(ref: string | null): { kind: keyof typeof METHOD | null; detail: string } {
  if (!ref) return { kind: null, detail: "" };
  const m = ref.match(/^(Card \(Stripe\)|Card|USDT|Wire transfer|PayPal)\s*/i);
  const kind = !m ? "hand" : /^card/i.test(m[1]) ? "card" : /^usdt/i.test(m[1]) ? "usdt" : /^wire/i.test(m[1]) ? "wire" : "paypal";
  let rest = m ? ref.slice(m[0].length) : ref;
  if (rest.startsWith("(")) {
    // Take what is inside the outer brackets (they can hold brackets of their own, e.g. "TRC20 (Tron)").
    let depth = 0;
    let end = 0;
    for (let k = 0; k < rest.length; k++) {
      if (rest[k] === "(") depth++;
      else if (rest[k] === ")" && --depth === 0) {
        end = k;
        break;
      }
    }
    rest = rest.slice(1, end) + rest.slice(end + 1);
  }
  return { kind, detail: rest.replace(/^\s*·\s*/, "").trim() };
}

function PaidBy({ kind }: { kind: keyof typeof METHOD | null }) {
  if (!kind) return <span className="text-muted">—</span>;
  const m = METHOD[kind];
  return (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <Icon name={m.icon} size={16} className={m.color} />
      {m.label}
    </span>
  );
}

function StatusChip({ i }: { i: PlatformInvoice }) {
  if (i.status === "paid") return <Chip tone="success">Paid</Chip>;
  if (i.status === "void") return <Chip tone="neutral">Void</Chip>;
  if (i.slipUploadedAt) return <Chip tone="info">Reported</Chip>;
  return i.overdue ? <Chip tone="danger">Overdue</Chip> : <Chip tone="warn">Waiting</Chip>;
}

export function TransactionsPage() {
  return (
    <OwnerOnly>
      <Transactions />
    </OwnerOnly>
  );
}

function Transactions() {
  const [tab, setTab] = useState<Tab>("invoices");
  return (
    <>
      <PageHeader title="Transactions" subtitle="How each plan invoice was paid, and the payment slips companies sent" actions={<ButtonLink href="/platform/pending">Pending payments</ButtonLink>} />
      <div role="tablist" aria-label="Transactions" className="mb-4 flex gap-1 border-b border-line">
        {(
          [
            ["invoices", "Invoice payments", "doc"],
            ["slips", "Payment slips", "clipboard"],
          ] as Array<[Tab, string, IconName]>
        ).map(([t, label, icon]) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold outline-none transition-colors ${tab === t ? "border-info text-info" : "border-transparent text-muted hover:text-navy"}`}
          >
            <Icon name={icon} size={16} />
            {label}
          </button>
        ))}
      </div>
      {tab === "invoices" ? <Invoices /> : <Slips />}
    </>
  );
}

function Invoices() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Filter>("all");
  const [page, setPage] = useState(1);
  const search = useDebounced(q.trim());
  const list = useApi<Page<PlatformInvoice>>(`/platform/invoices${qs({ q: search, status: status === "all" ? "" : status, page, limit: 20 })}`);

  return (
    <>
      <SearchBar value={q} onChange={(v) => (setQ(v), setPage(1))} placeholder="Search company or invoice" />
      <Pills
        label="Status"
        value={status}
        onChange={(v) => (setStatus(v), setPage(1))}
        options={[
          { value: "all", label: "All" },
          { value: "open", label: "Waiting" },
          { value: "overdue", label: "Overdue" },
          { value: "paid", label: "Paid" },
          { value: "void", label: "Void" },
        ]}
      />
      {list.error ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <Loading />
      ) : (
        <>
          <Table
            variant="table"
            rows={list.data.items}
            rowKey={(i) => i.id}
            empty="No invoices match"
            columns={[
              {
                header: "Invoice",
                className: "whitespace-nowrap",
                cell: (i) => (
                  <span>
                    <b className="block text-info">{i.number}</b>
                    <span className="text-xs text-muted">{fmtDateTime(i.createdAt)}</span>
                  </span>
                ),
              },
              {
                header: "Company",
                className: "min-w-[180px]",
                cell: (i) => (
                  <span>
                    <Link href={`/platform/companies/${i.company.id}`} className="block font-semibold text-ink hover:text-info hover:underline">
                      {i.company.name}
                    </Link>
                    <span className="text-xs text-muted">{i.plan ? `${i.plan} plan` : "—"}</span>
                  </span>
                ),
              },
              { header: "Amount", className: "whitespace-nowrap text-right font-bold text-navy", cell: (i) => usd(i.totalCents, i.currency) },
              { header: "Paid by", cell: (i) => <PaidBy kind={i.status === "void" && !i.paymentRef ? null : splitRef(i.paymentRef).kind} /> },
              {
                header: "Reference",
                className: "max-w-[260px]",
                cell: (i) => {
                  const d = splitRef(i.paymentRef).detail;
                  return d ? <span className="block truncate font-mono text-xs text-info" title={d}>{d}</span> : <span className="text-muted">—</span>;
                },
              },
              { header: "Paid at", className: "whitespace-nowrap text-sm", cell: (i) => (i.paidAt ? fmtDateTime(i.paidAt) : i.status === "void" ? <span className="text-muted">—</span> : <span className="text-muted">Due {fmtDate(i.dueAt)}</span>) },
              { header: "Status", cell: (i) => <StatusChip i={i} /> },
            ]}
          />
          <Pager page={list.data.page} limit={list.data.limit} total={list.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}

const SLIP_STATUS: Record<Slip["status"], { label: string; tone: "warn" | "success" | "danger" | "neutral" }> = {
  waiting: { label: "Waiting", tone: "warn" },
  confirmed: { label: "Confirmed", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

function Slips() {
  const [page, setPage] = useState(1);
  const list = useApi<Page<Slip>>(`/platform/payment-slips${qs({ page, limit: 20 })}`);
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  return (
    <>
      <p className="mb-3 text-sm text-muted">Every slip companies sent for USDT and wire transfers. Waiting slips are checked on Pending payments.</p>
      <Table
        variant="table"
        rows={list.data.items}
        rowKey={(s) => s.id}
        empty="No slips sent yet"
        columns={[
          { header: "Sent", className: "whitespace-nowrap text-sm", cell: (s) => fmtDateTime(s.createdAt) },
          {
            header: "Company",
            className: "min-w-[170px]",
            cell: (s) => (
              <span>
                <Link href={`/platform/companies/${s.company.id}`} className="block font-semibold text-ink hover:text-info hover:underline">
                  {s.company.name}
                </Link>
                <span className="text-xs text-muted">{s.by ? `by ${s.by}` : ""}</span>
              </span>
            ),
          },
          { header: "Invoice", className: "whitespace-nowrap", cell: (s) => <b className="text-info">{s.invoice.number}</b> },
          { header: "Amount", className: "whitespace-nowrap text-right font-bold text-navy", cell: (s) => usd(s.invoice.totalCents, s.invoice.currency) },
          { header: "Method", cell: (s) => <PaidBy kind={s.method === "USDT" ? "usdt" : "wire"} /> },
          {
            header: "Reference",
            className: "max-w-[240px]",
            cell: (s) => (
              <span className="block truncate font-mono text-xs text-info" title={`${s.network}${s.txid ? ` · ${s.txid}` : ""}`}>
                {s.network}
                {s.txid ? ` · ${s.txid}` : ""}
              </span>
            ),
          },
          {
            header: "Slip",
            cell: (s) => (
              <a href={s.url} target="_blank" rel="noopener" className="flex items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-info hover:underline">
                <Icon name="eye" size={15} /> View
              </a>
            ),
          },
          { header: "Status", cell: (s) => <Chip tone={SLIP_STATUS[s.status].tone}>{SLIP_STATUS[s.status].label}</Chip> },
        ]}
      />
      <Pager page={list.data.page} limit={list.data.limit} total={list.data.total} onPage={setPage} />
    </>
  );
}
