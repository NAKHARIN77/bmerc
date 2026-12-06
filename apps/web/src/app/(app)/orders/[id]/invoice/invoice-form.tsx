"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import type { OrderDetail, OrderItem, RepairInvoice } from "@/lib/types";
import { NoAccess } from "@/components/app-shell";
import { StatusChip } from "@/components/chips";
import { money } from "@/components/order-bits";
import { Alert, Button, ButtonLink, Card, ErrorState, Field, Input, Loading, PageHeader, Select, Textarea } from "@/components/ui";

type Kind = "labor" | "part" | "other";
type Line = { key: number; kind: Kind; description: string; qty: string; unitPrice: string; jobId: string | null; jobPartId: string | null };
const cents = (v: string) => Math.round(Number(v || 0) * 100);
const amount = (l: Line) => Math.round(Number(l.qty || 0) * cents(l.unitPrice));
const FINISHED = ["qc_passed", "dispatched"];
let nextKey = 1;
const line = (l: Omit<Line, "key">): Line => ({ key: nextKey++, ...l });

/** Labor plus every part used: the usual lines for one finished item. Prices are left for the user. */
const linesFor = (it: OrderItem): Line[] =>
  it.status === "unrepairable"
    ? [line({ kind: "labor", description: `Inspection, ${it.device.model} (could not be repaired)`, qty: "1", unitPrice: "", jobId: it.id, jobPartId: null })]
    : [
        line({ kind: "labor", description: `Repair labor, ${it.device.model}`, qty: "1", unitPrice: "", jobId: it.id, jobPartId: null }),
        ...it.parts.map((p) => line({ kind: "part", description: `${p.part.name} (${p.part.sku})`, qty: String(p.qty), unitPrice: "", jobId: it.id, jobPartId: p.id })),
      ];

/** Create or edit the order's one invoice. Lines are grouped under the item they are for. */
export function OrderInvoiceFormPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const allowed = can("company_admin", "site_manager");
  const order = useApi<OrderDetail>(allowed ? `/orders/${id}` : null);
  const existing = useApi<RepairInvoice>(allowed && order.data?.invoice ? `/job-invoices/${order.data.invoice.id}` : null);
  if (!allowed) return <NoAccess />;
  if (order.error) return <ErrorState error={order.error} onRetry={order.reload} />;
  if (!order.data || (order.data.invoice && !existing.data)) return <Loading />;
  return <Form order={order.data} invoice={existing.data ?? null} />;
}

function Form({ order: o, invoice }: { order: OrderDetail; invoice: RepairInvoice | null }) {
  const router = useRouter();
  const [lines, setLines] = useState<Line[]>(() =>
    invoice
      ? invoice.lines.map((l) => line({ kind: l.kind, description: l.description, qty: String(l.qty), unitPrice: (l.unitPriceCents / 100).toString(), jobId: l.jobId, jobPartId: l.jobPartId }))
      : o.items.filter((it) => FINISHED.includes(it.status)).flatMap(linesFor),
  );
  const [dueDays, setDueDays] = useState("7");
  const [note, setNote] = useState(invoice?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currency = invoice?.currency ?? o.invoice?.currency;
  const show = (c: number) => (currency ? money(c, currency) : (c / 100).toFixed(2));
  const subtotal = lines.reduce((a, l) => a + amount(l), 0);
  const back = invoice ? `/repair-invoices/${invoice.id}` : `/orders/${o.id}`;

  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const remove = (key: number) => setLines((ls) => ls.filter((l) => l.key !== key));
  const add = (jobId: string | null) => setLines((ls) => [...ls, line({ kind: jobId ? "labor" : "other", description: "", qty: "1", unitPrice: "", jobId, jobPartId: null })]);

  async function save() {
    const filled = lines.filter((l) => l.description.trim());
    if (!filled.length) return setError("Add at least one line with a description.");
    setBusy(true);
    setError(null);
    const body = {
      lines: filled.map((l) => ({ kind: l.kind, description: l.description.trim(), qty: Number(l.qty), unitPriceCents: cents(l.unitPrice), jobId: l.jobId, jobPartId: l.jobPartId })),
      dueDays: Number(dueDays),
      note: note.trim() || null,
    };
    try {
      const r = invoice
        ? await api<{ id: string }>(`/job-invoices/${invoice.id}`, { method: "PATCH", body })
        : await api<{ id: string }>(`/orders/${o.id}/invoice`, { method: "POST", body });
      router.replace(`/repair-invoices/${r.id}`);
    } catch (e) {
      const f = e instanceof ApiError ? Object.values(e.fieldErrors())[0] : null;
      setError(f ? `Check the lines: ${f}` : errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={invoice ? `Edit invoice ${invoice.number}` : `New invoice for order ${o.number}`}
        subtitle={`${o.customer.name} · ${o.items.length} ${o.items.length === 1 ? "item" : "items"} · one invoice for the whole order`}
        actions={
          <ButtonLink href={back} variant="secondary">
            Cancel
          </ButtonLink>
        }
      />
      <p className="mb-3 text-[13px] text-muted">
        Prices are in your company&apos;s repair currency, before tax. Tax is added at the rate set in Company settings. Items still in repair can be added to this
        invoice later.
      </p>
      {invoice && invoice.paidCents > 0 && (
        <Alert tone="warn">
          {show(invoice.paidCents)} is already paid on this invoice. You can add lines; the total cannot go below what was paid.
        </Alert>
      )}

      {o.items.map((it, i) => {
        const mine = lines.filter((l) => l.jobId === it.id);
        const done = FINISHED.includes(it.status) || it.status === "unrepairable";
        return (
          <Card key={it.id} className="mb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <b className="text-base">
                  {i + 1}. {it.device.model}
                </b>
                <div className="text-[13px] text-muted">
                  Job {it.number} · Serial <span className="font-mono">{it.device.serialNo}</span>
                </div>
              </div>
              <StatusChip status={it.status} />
            </div>
            <div className="mt-3">
              {mine.map((l) => (
                <LineRow key={l.key} line={l} onChange={(patch) => set(l.key, patch)} onRemove={() => remove(l.key)} />
              ))}
              {mine.length === 0 && <p className="mb-3 text-sm text-muted">{done ? "Nothing charged for this item yet." : "Still in repair. Add it to the invoice when it is finished, or charge something now."}</p>}
            </div>
            <div className="flex flex-wrap gap-2.5">
              {mine.length === 0 && done && (
                <Button variant="secondary" icon="plus" onClick={() => setLines((ls) => [...ls, ...linesFor(it)])}>
                  {it.status === "unrepairable" ? "Add inspection fee" : it.parts.length ? "Add labor and parts used" : "Add labor"}
                </Button>
              )}
              <Button variant="ghost" className="h-11" onClick={() => add(it.id)}>
                + Add line
              </Button>
            </div>
          </Card>
        );
      })}

      <Card className="mb-3">
        <b className="text-base">Charges for the whole order</b>
        <p className="mb-3 text-[13px] text-muted">Shipping, a discount, a deposit already agreed: anything that is not for one item.</p>
        {lines
          .filter((l) => l.jobId === null)
          .map((l) => (
            <LineRow key={l.key} line={l} onChange={(patch) => set(l.key, patch)} onRemove={() => remove(l.key)} />
          ))}
        <Button variant="ghost" className="h-11" onClick={() => add(null)}>
          + Add line
        </Button>
      </Card>

      <Card>
        <div className="grid gap-x-4 sm:grid-cols-[160px_1fr]">
          <Field label="Due in (days)">{(fid) => <Input id={fid} type="number" min={0} max={365} value={dueDays} onChange={(e) => setDueDays(e.target.value)} />}</Field>
          <Field label="Note on the invoice (optional)">{(fid) => <Textarea id={fid} className="h-11" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. 30-day warranty on replaced boards" />}</Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-soft pt-3">
          <span className="text-sm text-muted">
            Subtotal before tax: <b className="text-ink">{show(subtotal)}</b>
          </span>
          <Button busy={busy} onClick={() => void save()} disabled={!lines.length}>
            {invoice ? "Save invoice" : "Issue invoice"}
          </Button>
        </div>
        {error && (
          <div className="mt-3">
            <Alert>{error}</Alert>
          </div>
        )}
      </Card>
    </>
  );
}

function LineRow({ line: l, onChange, onRemove }: { line: Line; onChange: (patch: Partial<Line>) => void; onRemove: () => void }) {
  return (
    <div className="mb-3 grid gap-2 rounded-lg bg-[#f6f8ff] p-3 md:grid-cols-[110px_1fr_80px_130px_110px_auto] md:items-center">
      <Select aria-label="Kind" value={l.kind} onChange={(e) => onChange({ kind: e.target.value as Kind })}>
        <option value="labor">Labor</option>
        <option value="part">Part</option>
        <option value="other">Other</option>
      </Select>
      <Input aria-label="Description" value={l.description} onChange={(e) => onChange({ description: e.target.value })} placeholder="Description" />
      <Input aria-label="Quantity" type="number" min={0} step="any" value={l.qty} onChange={(e) => onChange({ qty: e.target.value })} />
      <Input aria-label="Unit price" type="number" min={0} step="0.01" value={l.unitPrice} onChange={(e) => onChange({ unitPrice: e.target.value })} placeholder="Unit price" />
      <span className="text-right text-sm font-semibold">{(amount(l) / 100).toFixed(2)}</span>
      <Button variant="ghost" className="h-8" onClick={onRemove}>
        Remove
      </Button>
    </div>
  );
}
