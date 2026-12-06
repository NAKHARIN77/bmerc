"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import { fmtDate } from "@/lib/format";
import type { RepairInvoice } from "@/lib/types";
import { NoAccess } from "@/components/app-shell";
import { money } from "@/components/order-bits";
import { Alert, Button, ButtonLink, Card, Chip, ErrorState, Field, Input, Loading, PageHeader, Select, Table } from "@/components/ui";

const METHOD = { bank_transfer: "Bank transfer", cash: "Cash", other: "Other" } as const;
const STATUS = {
  unpaid: <Chip tone="warn">Unpaid</Chip>,
  partial: <Chip tone="info">Part paid</Chip>,
  paid: <Chip tone="success">Paid</Chip>,
  void: <Chip tone="neutral">Void</Chip>,
} as const;
const PRINT_CSS = `@media print { aside, header, .no-print { display: none !important; } main { margin: 0 !important; padding: 0 !important; } }`;

/** Repair invoice for one order: printable for the customer, with payments received and their balance. */
export function RepairInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const allowed = can("company_admin", "site_manager");
  const inv = useApi<RepairInvoice>(allowed ? `/job-invoices/${id}` : null);
  // null until the user types: the box then shows the balance due, so a full payment needs no typing.
  const [typed, setTyped] = useState<string | null>(null);
  const [method, setMethod] = useState<"bank_transfer" | "cash" | "other">("bank_transfer");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!allowed) return <NoAccess />;
  if (inv.error) return <ErrorState error={inv.error} onRetry={inv.reload} />;
  if (!inv.data) return <Loading />;
  const i = inv.data;
  const balance = i.totalCents - i.paidCents;
  const amount = typed ?? (balance / 100).toFixed(2);
  const tax = `${(i.taxRateBps / 100).toFixed(i.taxRateBps % 100 ? 2 : 0)}%`;
  // Lines under the item they are for, in the order's item order; charges for the whole order last.
  const groups = [
    ...i.items.map((it, n) => ({ key: it.id, title: `${n + 1}. ${it.device.model}`, detail: `Serial ${it.device.serialNo} · Job ${it.number}`, lines: i.lines.filter((l) => l.jobId === it.id) })),
    { key: "order", title: i.items.length > 1 ? "Whole order" : "Other charges", detail: "", lines: i.lines.filter((l) => !l.jobId || !i.items.some((it) => it.id === l.jobId)) },
  ].filter((g) => g.lines.length > 0);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      setTyped(null);
      setRef("");
      inv.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <style>{PRINT_CSS}</style>
      <PageHeader
        title={`Invoice ${i.number}`}
        subtitle={`Order ${i.order.number} · ${i.order.customer.name}`}
        actions={
          <span className="no-print flex flex-wrap gap-2.5">
            <ButtonLink href={`/orders/${i.order.id}`} variant="secondary">
              Back to order
            </ButtonLink>
            {i.status !== "void" && (
              <ButtonLink href={`/orders/${i.order.id}/invoice`} variant="secondary">
                Edit lines
              </ButtonLink>
            )}
            <Button onClick={() => window.print()}>Print</Button>
          </span>
        }
      />
      {error && <Alert>{error}</Alert>}
      <Card>
        <div className="flex flex-wrap justify-between gap-4">
          <div>
            <b className="text-lg text-navy">{i.company.legalName ?? i.company.name}</b>
            {i.company.taxId && <div className="text-sm text-muted">Tax ID {i.company.taxId}</div>}
            {i.company.billingAddress && <div className="whitespace-pre-line text-sm text-muted">{i.company.billingAddress}</div>}
          </div>
          <div className="text-right text-sm">
            <div className="text-lg font-bold">INVOICE {i.number}</div>
            <div>Issued {fmtDate(i.issuedAt)}</div>
            {i.dueAt && <div>Due {fmtDate(i.dueAt)}</div>}
            <div className="mt-1">{STATUS[i.status]}</div>
          </div>
        </div>
        <div className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <div className="text-xs font-medium text-muted">Bill to</div>
            <b>{i.order.customer.name}</b>
            {i.order.customer.contactName && <div>{i.order.customer.contactName}</div>}
            {i.order.customer.email && <div>{i.order.customer.email}</div>}
            {i.order.customer.phone && <div>{i.order.customer.phone}</div>}
          </div>
          <div>
            <div className="text-xs font-medium text-muted">Repair order</div>
            <div>
              Order {i.order.number} · {i.items.length} {i.items.length === 1 ? "item" : "items"}
            </div>
            <div>Received {fmtDate(i.order.receivedAt)}</div>
            <div>Site {i.order.site.name}</div>
          </div>
        </div>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs font-medium text-muted">
                <th className="py-2 pr-3 font-medium">Description</th>
                <th className="py-2 pr-3 font-medium">Qty</th>
                <th className="py-2 pr-3 font-medium">Unit price</th>
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.key}>
                <tr>
                  <th colSpan={4} scope="rowgroup" className="pb-1 pt-4 text-left text-[13px] font-semibold text-navy">
                    {g.title}
                    {g.detail && <span className="ml-2 font-normal text-muted">{g.detail}</span>}
                  </th>
                </tr>
                {g.lines.map((l) => (
                  <tr key={l.id} className="border-b border-soft">
                    <td className="py-2 pr-3">{l.description}</td>
                    <td className="py-2 pr-3">{l.qty}</td>
                    <td className="whitespace-nowrap py-2 pr-3">{money(l.unitPriceCents, i.currency)}</td>
                    <td className="whitespace-nowrap py-2 text-right">{money(l.amountCents, i.currency)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        <div className="ml-auto mt-4 max-w-[320px] space-y-1 text-sm">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{money(i.subtotalCents, i.currency)}</span>
          </div>
          <div className="flex justify-between text-muted">
            <span>Tax {tax}</span>
            <span>{money(i.taxCents, i.currency)}</span>
          </div>
          <div className="flex justify-between border-t border-soft pt-1.5 font-bold">
            <span>Total</span>
            <span>{money(i.totalCents, i.currency)}</span>
          </div>
          <div className="flex justify-between text-muted">
            <span>Paid</span>
            <span>{money(i.paidCents, i.currency)}</span>
          </div>
          <div className="flex justify-between font-bold">
            <span>Balance</span>
            <span>{money(i.status === "void" ? 0 : balance, i.currency)}</span>
          </div>
        </div>
        {i.note && <p className="mt-4 whitespace-pre-line text-sm text-muted">{i.note}</p>}
        <p className="mt-4 text-xs text-muted">This is an invoice, not a tax invoice.</p>
      </Card>

      <div className="no-print mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <b className="text-base">Payments received</b>
          <div className="mt-3">
            <Table
              rows={i.payments}
              rowKey={(p) => p.id}
              empty="No payment recorded yet"
              columns={[
                { header: "Date", cell: (p) => fmtDate(p.paidAt) },
                { header: "Method", cell: (p) => METHOD[p.method] },
                { header: "Reference", cell: (p) => p.reference ?? "—" },
                { header: "Amount", emphasis: true, cell: (p) => money(p.amountCents, i.currency) },
              ]}
            />
          </div>
        </Card>
        {i.status !== "void" && i.status !== "paid" && (
          <Card>
            <b className="text-base">Record a payment</b>
            <div className="mt-3 grid gap-x-3 sm:grid-cols-2">
              <Field label={`Amount (${i.currency})`} hint={`Balance due ${money(balance, i.currency)}. Change it for a part payment.`}>
                {(fid) => <Input id={fid} type="number" min={0} step="0.01" value={amount} onChange={(e) => setTyped(e.target.value)} />}
              </Field>
              <Field label="Method">
                {(fid) => (
                  <Select id={fid} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="cash">Cash</option>
                    <option value="other">Other</option>
                  </Select>
                )}
              </Field>
            </div>
            <Field label="Reference (optional)">{(fid) => <Input id={fid} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Bank reference or receipt number" />}</Field>
            <div className="flex flex-wrap justify-between gap-2">
              {i.paidCents === 0 && (
                <Button
                  variant="danger"
                  busy={busy === "void"}
                  onClick={() => {
                    const reason = window.prompt("Why void this invoice?");
                    if (reason && reason.trim().length >= 3) void run("void", () => api(`/job-invoices/${i.id}/void`, { method: "POST", body: { reason } }));
                  }}
                >
                  Void invoice
                </Button>
              )}
              <Button
                busy={busy === "pay"}
                disabled={!(Number(amount) > 0)}
                onClick={() => run("pay", () => api(`/job-invoices/${i.id}/payments`, { method: "POST", body: { amountCents: Math.round(Number(amount) * 100), method, reference: ref.trim() || undefined } }))}
              >
                Record payment
              </Button>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
