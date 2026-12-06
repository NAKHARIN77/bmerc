"use client";

import { DEVICE_KIND_LABEL } from "@bmerc/shared";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { addressLines } from "@/lib/address";
import { fmtDate } from "@/lib/format";
import type { Assignee, MinerModel, OrderDetail, OrderItem } from "@/lib/types";
import { StatusChip } from "@/components/chips";
import { NoAccess } from "@/components/app-shell";
import { useSession } from "@/lib/session";
import { AddressBlock, CopyAddressButton } from "@/components/shipping-address";
import { ItemFields, itemBody, newItem, sortErrors, type ItemDraft, type ItemErrors } from "@/components/order-item-fields";
import { InvoiceStatusChip, OrderStatusChip, itemsLabel, money } from "@/components/order-bits";
import { Alert, Button, ButtonLink, Card, ErrorState, Loading, PageHeader, Textarea } from "@/components/ui";

const FINISHED = ["qc_passed", "unrepairable", "dispatched"];

/**
 * One order: who sent it, every item in it and how far each one is, the one invoice for the whole order,
 * and sending the finished items back. Technicians do the repair work on each item's own job page.
 */
export function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const received = useSearchParams().get("received");
  const allowed = can("company_admin", "site_manager", "head_technician");
  const order = useApi<OrderDetail>(allowed ? `/orders/${id}` : null);
  const [adding, setAdding] = useState(false);
  const back = (
    <ButtonLink href="/orders" variant="secondary">
      Back to orders
    </ButtonLink>
  );
  if (!allowed) return <NoAccess />;
  if (order.error) {
    return (
      <>
        <PageHeader title="Order" actions={back} />
        <ErrorState error={order.error} onRetry={order.reload} />
      </>
    );
  }
  if (!order.data) return <Loading />;
  const o = order.data;
  const finished = o.items.filter((i) => FINISHED.includes(i.status)).length;

  return (
    <>
      <PageHeader
        title={`Order ${o.number}`}
        subtitle={`${o.customer.name} · ${o.site.name} · received ${fmtDate(o.receivedAt)}${o.createdBy ? ` by ${o.createdBy}` : ""}`}
        actions={
          <>
            {back}
            {o.can.addItem && !adding && <Button onClick={() => setAdding(true)}>+ Add item</Button>}
          </>
        }
      />
      {received && (
        <div className="mb-4 rounded-lg bg-[#d1fae5] px-4 py-3 font-semibold text-success">
          Order {o.number} received with {itemsLabel(o.items.length)}. {o.items.length === 1 ? "It is" : "They are"} now in To Do on the technician board.
        </div>
      )}

      <Card className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <b className="text-base">
              {finished} of {itemsLabel(o.items.length)} finished
            </b>
            <p className="mt-1 text-sm text-muted">{PROGRESS_HINT[o.status]}</p>
          </div>
          <OrderStatusChip status={o.status} />
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuemin={0} aria-valuemax={o.items.length} aria-valuenow={finished} aria-label="Items finished">
          <div className="h-full rounded-full bg-success transition-[width]" style={{ width: `${(finished / o.items.length) * 100}%` }} />
        </div>
      </Card>

      {adding && <AddItemCard order={o} onClose={() => setAdding(false)} onSaved={order.reload} />}

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <ItemsCard order={o} onChanged={order.reload} />
        <div className="flex flex-col gap-4">
          {o.can.bill && <InvoiceCard order={o} />}
          <CustomerCard order={o} />
          <NoteCard order={o} onSaved={order.reload} />
        </div>
      </div>
    </>
  );
}

const PROGRESS_HINT = {
  in_progress: "Technicians are still working on this order.",
  ready: "Every item is finished. Send them back to the customer.",
  returned: "Everything in this order went back to the customer.",
} as const;

/** Every item in the order with its own status, and one button to send back whatever is finished. */
function ItemsCard({ order: o, onChanged }: { order: OrderDetail; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = o.items.filter((i) => i.canReturn);
  const onBench = o.items.filter((i) => !FINISHED.includes(i.status)).length;
  const currency = o.invoice?.currency;

  async function returnAll() {
    const unpaid = o.invoice && o.invoice.status !== "paid" ? `\n\nThe invoice is not fully paid yet (${money(o.invoice.totalCents - o.invoice.paidCents, o.invoice.currency)} left).` : "";
    const notBilled = o.can.bill && !o.invoice ? "\n\nThis order has no invoice yet." : "";
    if (!window.confirm(`Return ${itemsLabel(ready.length)} to ${o.customer.name}?${onBench ? `\n${itemsLabel(onBench)} still on the bench will stay here.` : ""}${unpaid}${notBilled}`)) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/orders/${o.id}/return`, { method: "POST", body: { jobIds: ready.map((i) => i.id) } });
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <b className="text-base">Items in this order</b>
        {ready.length > 0 && (
          <Button busy={busy} onClick={() => void returnAll()} icon="truck">
            {ready.length === o.items.length ? "Return all to customer" : `Return ${itemsLabel(ready.length)} to customer`}
          </Button>
        )}
      </div>
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <ul className="mt-3 divide-y divide-soft">
        {o.items.map((it, i) => (
          <ItemRow key={it.id} item={it} index={i + 1} currency={currency} billing={o.can.bill && !!o.invoice} />
        ))}
      </ul>
    </Card>
  );
}

function ItemRow({ item: it, index, currency, billing }: { item: OrderItem; index: number; currency?: string; billing: boolean }) {
  const title = `${index}. ${it.device.model}`;
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3.5">
      {/* On a phone the description takes the whole row; price and status drop below it. */}
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        <div className="text-[15px] font-semibold text-ink">
          {it.canOpen ? (
            <Link href={`/jobs/${it.id}`} className="text-info hover:underline">
              {title}
            </Link>
          ) : (
            title
          )}
          <span className="ml-2 text-xs font-normal text-muted">{DEVICE_KIND_LABEL[it.device.kind]}</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px]">
          <span>
            <span className="text-muted">Job</span> <span className="text-ink">{it.number}</span>
          </span>
          <span>
            <span className="text-muted">Serial</span> <span className="font-mono text-ink">{it.device.serialNo}</span>
          </span>
          <span>
            <span className="text-muted">Technician</span> <span className="text-ink">{it.assignee?.fullName ?? "Unassigned"}</span>
          </span>
          {it.parts.length > 0 && (
            <span>
              <span className="text-muted">Parts</span> <span className="text-ink">{it.parts.map((p) => `${p.part.name} × ${p.qty}`).join(", ")}</span>
            </span>
          )}
        </div>
        <div className="mt-1 text-[13px] text-muted">
          Fault: <span className="text-ink">{it.reportedFault ?? "Not given"}</span>
          {it.unrepairableReason && <span className="text-danger"> · Cannot repair: {it.unrepairableReason}</span>}
        </div>
      </div>
      {billing && currency && (
        <div className="shrink-0 sm:text-right">
          <div className="text-sm font-semibold text-navy">{it.billedCents === null ? "—" : money(it.billedCents, currency)}</div>
          <div className="text-[11px] text-muted">{it.billedCents === null ? "Not on invoice" : "On invoice"}</div>
        </div>
      )}
      <div className="shrink-0">
        <StatusChip status={it.status} />
      </div>
    </li>
  );
}

/** The order's one invoice: create it, open it, or see that finished items are not on it yet. */
function InvoiceCard({ order: o }: { order: OrderDetail }) {
  const inv = o.invoice;
  const billable = o.items.filter((i) => FINISHED.includes(i.status));
  const missing = inv ? billable.filter((i) => i.billedCents === null && i.status !== "unrepairable") : [];
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <b className="text-base">Invoice</b>
        {inv && <InvoiceStatusChip status={inv.status} />}
      </div>
      {inv ? (
        <>
          <dl className="mt-3 space-y-1 text-sm">
            <Line label={inv.number} value={money(inv.totalCents, inv.currency)} strong />
            <Line label="Paid" value={money(inv.paidCents, inv.currency)} />
            <Line label="Left to pay" value={money(inv.totalCents - inv.paidCents, inv.currency)} strong />
          </dl>
          {missing.length > 0 && (
            <p className="mt-3 rounded-lg bg-[#fef3c7] px-3 py-2 text-[13px] text-ink">
              {itemsLabel(missing.length)} finished after this invoice {missing.length === 1 ? "is" : "are"} not on it yet.{" "}
              <Link href={`/orders/${o.id}/invoice`} className="font-semibold text-info hover:underline">
                Add to invoice
              </Link>
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2.5">
            <ButtonLink href={`/repair-invoices/${inv.id}`}>Open invoice</ButtonLink>
            <ButtonLink href={`/orders/${o.id}/invoice`} variant="secondary">
              Edit lines
            </ButtonLink>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 text-sm text-muted">
            Not billed yet. One invoice covers the whole order.{" "}
            {billable.length ? `${itemsLabel(billable.length)} can be billed now; the rest can be added when finished.` : "You can bill when items are finished, or now for a deposit."}
          </p>
          <div className="mt-4">
            <ButtonLink href={`/orders/${o.id}/invoice`}>Create invoice</ButtonLink>
          </div>
        </>
      )}
      {o.voidedInvoices.length > 0 && (
        <p className="mt-3 text-xs text-muted">
          Voided:{" "}
          {o.voidedInvoices.map((v, i) => (
            <span key={v.id}>
              {i > 0 && ", "}
              <Link href={`/repair-invoices/${v.id}`} className="text-info hover:underline">
                {v.number}
              </Link>
            </span>
          ))}
        </p>
      )}
    </Card>
  );
}

const Line = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className={`flex justify-between gap-3 ${strong ? "font-semibold text-ink" : "text-muted"}`}>
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
);

function CustomerCard({ order: o }: { order: OrderDetail }) {
  const { can } = useSession();
  const c = o.customer;
  const hasAddress = addressLines(c).length > 0;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-base">Customer</b>
        <Link href={`/customers/${c.id}`} className="text-sm font-semibold text-info hover:underline">
          {c.name}
        </Link>
      </div>
      <div className="mt-2 space-y-0.5 text-sm text-ink">
        {c.contactName && <div>{c.contactName}</div>}
        {c.phone && (
          <a className="block text-info hover:underline" href={`tel:${c.phone.replace(/[^+\d]/g, "")}`}>
            {c.phone}
          </a>
        )}
        {c.email && (
          <a className="block break-all text-info hover:underline" href={`mailto:${c.email}`}>
            {c.email}
          </a>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <b className="text-sm">Send back to</b>
        {hasAddress && <CopyAddressButton name={c.name} contact={c.contactName} phone={c.phone} address={c} />}
      </div>
      <div className="mt-2">
        {hasAddress ? (
          <AddressBlock name={c.name} contact={c.contactName} phone={c.phone} address={c} />
        ) : (
          <p className="text-sm text-muted">
            No shipping address yet.{" "}
            {can("company_admin") && (
              <Link className="font-semibold text-info hover:underline" href={`/customers/${c.id}/edit`}>
                Add one
              </Link>
            )}
          </p>
        )}
      </div>
    </Card>
  );
}

function NoteCard({ order: o, onSaved }: { order: OrderDetail; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(o.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!o.note && !o.can.editNote) return null;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/orders/${o.id}`, { method: "PATCH", body: { note: note.trim() || null } });
      setEditing(false);
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <b className="text-base">Note</b>
        {o.can.editNote && !editing && (
          <Button variant="ghost" className="h-8" onClick={() => (setNote(o.note ?? ""), setEditing(true))}>
            {o.note ? "Edit" : "+ Add note"}
          </Button>
        )}
      </div>
      {editing ? (
        <div className="mt-2">
          <Textarea aria-label="Note for the whole order" value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          {error && <p className="mt-1 text-xs text-danger">{error}</p>}
          <div className="mt-2 flex gap-2.5">
            <Button busy={busy} onClick={() => void save()}>
              Save
            </Button>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <p className="mt-2 whitespace-pre-line text-sm text-ink">{o.note ?? <span className="text-muted">No note for this order.</span>}</p>
      )}
    </Card>
  );
}

/** One more item for this order: the same questions as at intake, customer and site already known. */
function AddItemCard({ order: o, onClose, onSaved }: { order: OrderDetail; onClose: () => void; onSaved: () => void }) {
  const [item, setItem] = useState<ItemDraft>(() => newItem());
  const models = useApi<MinerModel[]>("/miner-models");
  const assignees = useApi<Assignee[]>(`/jobs/assignees?siteId=${o.site.id}`);
  const [errors, setErrors] = useState<ItemErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      await api(`/orders/${o.id}/items`, { method: "POST", body: itemBody(item, models.data ?? []) });
      onSaved();
      onClose();
    } catch (e) {
      const sorted = sortErrors(e);
      // A single item comes back with plain field names, not items.0.field.
      setErrors({ ...(sorted.fields as ItemErrors), ...sorted.rows[0] });
      setError(sorted.rest);
      setBusy(false);
    }
  }

  return (
    <Card className="mb-4">
      <b className="mb-3 block text-base">Add an item to {o.number}</b>
      <ItemFields item={item} title={`Item ${o.items.length + 1}`} onChange={(patch) => setItem((it) => ({ ...it, ...patch }))} models={models.data ?? []} assignees={assignees.data ?? []} errors={errors} />
      {error && <Alert>{error}</Alert>}
      <div className="flex justify-end gap-2.5">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button busy={busy} onClick={() => void save()}>
          Receive item
        </Button>
      </div>
    </Card>
  );
}
