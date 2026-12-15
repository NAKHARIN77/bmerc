"use client";

import { CARRIER_LABEL, countries, DEVICE_KIND_LABEL } from "@bmerc/shared";
import QRCode from "qrcode";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import { addressLines } from "@/lib/address";
import { fmtDate, fmtDateTime } from "@/lib/format";
import type { Accessory, OrderDetail, OrderItem } from "@/lib/types";
import { accessoriesText } from "./accessories";
import { NoAccess } from "@/components/app-shell";
import { Button, ButtonLink, Card, ErrorState, Loading, PageHeader, Select } from "@/components/ui";

// Printed papers for an order (owner's feedback 2026-12-09):
// - Work order: a summary page for the whole order, then one A4 page per item kept with the device
//   on the bench (its QR opens the job). The person picks which to print.
// - Delivery note: one A4 page that goes in the box when items are sent back.
// Only the papers print: the menu, header and buttons are hidden, and each paper starts a new page.

const PRINT_CSS = `
@media print {
  /* margin 0 stops the browser adding its own date/URL header and footer; the paper keeps 12 mm itself. */
  @page { size: A4; margin: 0; }
  html, body { background: #fff !important; }
  aside, header, .no-print { display: none !important; }
  main { margin: 0 !important; padding: 0 !important; max-width: none !important; }
  .paper { box-shadow: none !important; border: 0 !important; border-radius: 0 !important; padding: 12mm !important; margin: 0 !important; max-width: none !important; }
  .paper + .paper { break-before: page; }
  .paper { break-inside: avoid; }
}`;

const PRIORITY = { low: "Low", normal: "Normal", high: "High", urgent: "URGENT" } as const;

const countryName = (c: string | null) => (c ? (countries().find((x) => x.code === c)?.name ?? c) : null);

/** Loads the order for both papers, with the same access as the order page. */
function useOrder() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const allowed = can("company_admin", "site_manager", "head_technician");
  const order = useApi<OrderDetail>(allowed ? `/orders/${id}` : null);
  return { id, allowed, order };
}

/** Who sends the paper: the company name and the site's address. */
function Sender({ o }: { o: OrderDetail }) {
  const lines = [o.site.address, o.site.province, countryName(o.site.country)].filter(Boolean);
  return (
    <div>
      <div className="text-lg font-bold text-navy">{o.site.company.legalName ?? o.site.company.name}</div>
      <div className="text-[13px] text-muted">Site: {o.site.name}</div>
      {lines.length > 0 && <div className="text-[13px] text-muted">{lines.join(", ")}</div>}
    </div>
  );
}

function Box({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-lg border border-line p-3 ${className}`}>
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className="text-[13px] leading-relaxed text-ink">{children}</div>
    </div>
  );
}

/** Accessories with a box to tick on paper: received (work order) or packed (delivery note). */
function Checklist({ list }: { list: Accessory[] }) {
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-0.5">
      {list.map((a) => (
        <span key={a.name} className="whitespace-nowrap">
          <span className="mr-1 inline-block h-3 w-3 translate-y-[1px] border border-ink/60" aria-hidden />
          {a.name}
          {a.qty > 1 ? ` × ${a.qty}` : ""}
        </span>
      ))}
    </span>
  );
}

function SignLine({ label }: { label: string }) {
  return (
    <div>
      <div className="h-12 border-b border-ink/60" />
      <div className="mt-1 flex justify-between text-[12px] text-muted">
        <span>{label}</span>
        <span>Date ____ / ____ / ______</span>
      </div>
    </div>
  );
}

function Shell({ title, subtitle, back, actions, children }: { title: string; subtitle: string; back: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <style>{PRINT_CSS}</style>
      <div className="no-print">
        <PageHeader
          title={title}
          subtitle={subtitle}
          actions={
            <span className="flex flex-wrap items-center gap-2.5">
              <ButtonLink href={back} variant="secondary">
                Back to order
              </ButtonLink>
              {actions}
              <Button icon="printer" onClick={() => window.print()}>
                Print
              </Button>
            </span>
          }
        />
      </div>
      <div className="flex flex-col gap-5">{children}</div>
    </>
  );
}

// ───────────────────────── Work order ─────────────────────────

type WorkOrderLayout = "both" | "summary" | "items";
const LAYOUTS: { value: WorkOrderLayout; label: string }[] = [
  { value: "both", label: "Summary + one page per item" },
  { value: "summary", label: "Summary only (1 page)" },
  { value: "items", label: "One page per item only" },
];

/**
 * /orders/[id]/work-order: a summary page for the whole order (all items in one table),
 * then one page per item to keep with each device. The person picks which to print.
 * ?job=<id> prints only that item's page.
 */
export function WorkOrderPage() {
  const { id, allowed, order } = useOrder();
  const only = useSearchParams().get("job");
  const [layout, setLayout] = useState<WorkOrderLayout>("both");
  if (!allowed) return <NoAccess />;
  if (order.error) return <ErrorState error={order.error} onRetry={order.reload} />;
  if (!order.data) return <Loading />;
  const o = order.data;
  const items = only ? o.items.filter((i) => i.id === only) : o.items;
  const showSummary = !only && layout !== "items";
  const showItems = !!only || layout !== "summary";
  const pages = (showSummary ? 1 : 0) + (showItems ? items.length : 0);
  return (
    <Shell
      title="Print work order"
      subtitle={`Order ${o.number} · ${pages === 1 ? "1 page" : `${pages} pages`}.${showItems ? " Keep each item page with its device." : ""}`}
      back={`/orders/${id}`}
      actions={
        !only && (
          <Select aria-label="What to print" value={layout} onChange={(e) => setLayout(e.target.value as WorkOrderLayout)} className="h-11" style={{ width: "auto" }}>
            {LAYOUTS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </Select>
        )
      }
    >
      {showSummary && <WorkOrderSummary o={o} />}
      {showItems && items.map((it) => <WorkOrderSheet key={it.id} o={o} it={it} index={o.items.indexOf(it) + 1} />)}
    </Shell>
  );
}

/** One page for the whole order: who sent what, and every item in one table. */
function WorkOrderSummary({ o }: { o: OrderDetail }) {
  const customerAddress = addressLines(o.customer);
  return (
    <Card className="paper mx-auto w-full max-w-[794px] p-8">
      <div className="flex items-start justify-between gap-6 border-b-2 border-navy pb-4">
        <Sender o={o} />
        <div className="text-right">
          <div className="text-2xl font-bold tracking-wide text-navy">WORK ORDER</div>
          <div className="mt-1 text-[15px] font-semibold">Order {o.number}</div>
          <div className="text-[13px] text-muted">Summary · {o.items.length === 1 ? "1 item" : `${o.items.length} items`}</div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <Box label="Customer">
          <b>{o.customer.name}</b>
          {o.customer.contactName && <div>{o.customer.contactName}</div>}
          {o.customer.phone && <div>{o.customer.phone}</div>}
          {customerAddress.length > 0 && <div className="text-muted">{customerAddress.join(", ")}</div>}
        </Box>
        <Box label="Received">
          <div>{fmtDateTime(o.receivedAt)}</div>
          <div>Items: {o.items.length}</div>
        </Box>
      </div>

      <table className="mt-5 w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-y border-ink/40 text-left text-[11px] uppercase tracking-wide text-muted">
            <th className="py-2 pr-2 font-semibold">#</th>
            <th className="py-2 pr-2 font-semibold">Item</th>
            <th className="py-2 pr-2 font-semibold">Serial number (SN)</th>
            <th className="py-2 pr-2 font-semibold">Job</th>
            <th className="py-2 pr-2 font-semibold">Fault reported</th>
            <th className="py-2 pr-2 font-semibold">Priority</th>
            <th className="py-2 font-semibold">Technician</th>
          </tr>
        </thead>
        <tbody>
          {o.items.map((it, i) => (
            <tr key={it.id} className="border-b border-line align-top">
              <td className="py-2 pr-2">{i + 1}</td>
              <td className="py-2 pr-2">
                <b>{it.device.model}</b>
                <div className="text-[11px] text-muted">{DEVICE_KIND_LABEL[it.device.kind]}</div>
                {it.accessories.length > 0 && <div className="text-[11px]">With: {accessoriesText(it.accessories)}</div>}
              </td>
              <td className="py-2 pr-2 font-mono">{it.device.serialNo}</td>
              <td className="py-2 pr-2 whitespace-nowrap">{it.number}</td>
              <td className="py-2 pr-2">{it.reportedFault ?? <span className="text-muted">Not given</span>}</td>
              <td className={`py-2 pr-2 ${it.priority === "urgent" || it.priority === "high" ? "font-semibold text-danger" : ""}`}>{PRIORITY[it.priority]}</td>
              <td className="py-2">{it.assignee?.fullName ?? <span className="text-muted">Not assigned</span>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={6} className="pt-2 pr-3 text-right font-semibold">
              Total
            </td>
            <td className="pt-2 font-semibold">{o.items.length === 1 ? "1 item" : `${o.items.length} items`}</td>
          </tr>
        </tfoot>
      </table>

      {o.note && (
        <Box label="Note for the whole order" className="mt-4">
          {o.note}
        </Box>
      )}

      <div className="mt-10 grid grid-cols-2 gap-10">
        <SignLine label="Received by" />
        <SignLine label="Customer" />
      </div>
      <div className="mt-6 text-center text-[10px] text-muted">Printed {fmtDateTime(new Date().toISOString())}</div>
    </Card>
  );
}

function WorkOrderSheet({ o, it, index }: { o: OrderDetail; it: OrderItem; index: number }) {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    // Scanning the page opens the job (after log-in), so a technician finds it without typing.
    QRCode.toDataURL(`${window.location.origin}/jobs/${it.id}`, { margin: 0, width: 220, errorCorrectionLevel: "M" }).then(setQr, () => setQr(null));
  }, [it.id]);
  const customerAddress = addressLines(o.customer);
  return (
    <Card className="paper mx-auto w-full max-w-[794px] p-8">
      <div className="flex items-start justify-between gap-6 border-b-2 border-navy pb-4">
        <Sender o={o} />
        <div className="text-right">
          <div className="text-2xl font-bold tracking-wide text-navy">WORK ORDER</div>
          <div className="mt-1 text-[15px] font-semibold">Job {it.number}</div>
          <div className="text-[13px] text-muted">
            Order {o.number} · item {index} of {o.items.length}
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-[1fr_auto] gap-5">
        <div className="grid grid-cols-2 gap-3">
          <Box label="Customer">
            <b>{o.customer.name}</b>
            {o.customer.contactName && <div>{o.customer.contactName}</div>}
            {o.customer.phone && <div>{o.customer.phone}</div>}
            {customerAddress.length > 0 && <div className="text-muted">{customerAddress.join(", ")}</div>}
          </Box>
          <Box label="Received">
            <div>{fmtDateTime(it.receivedAt)}</div>
            <div>
              Priority: <b className={it.priority === "urgent" || it.priority === "high" ? "text-danger" : ""}>{PRIORITY[it.priority]}</b>
            </div>
            <div>Technician: {it.assignee?.fullName ?? "Not assigned yet"}</div>
          </Box>
        </div>
        <div className="flex w-[130px] flex-col items-center">
          {qr ? <img src={qr} alt={`QR code for job ${it.number}`} className="h-[120px] w-[120px]" /> : <div className="h-[120px] w-[120px] rounded bg-soft" />}
          <div className="mt-1 text-center text-[10px] leading-tight text-muted">Scan to open the job</div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-3">
        <Box label="Item">{DEVICE_KIND_LABEL[it.device.kind]}</Box>
        <Box label="Model">{it.device.model}</Box>
        <Box label="Serial number (SN)">
          <span className="font-mono">{it.device.serialNo}</span>
        </Box>
      </div>

      <Box label="Accessories received with it" className="mt-3">
        {it.accessories.length ? <Checklist list={it.accessories} /> : "None"}
      </Box>
      <Box label="Fault reported by the customer" className="mt-3 min-h-[70px]">
        {it.reportedFault ?? "Not given"}
      </Box>
      {o.note && (
        <Box label="Note for the whole order" className="mt-3">
          {o.note}
        </Box>
      )}

      <div className="mt-3 rounded-lg border border-line p-3">
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Technician notes · work done · parts used</div>
        {Array.from({ length: 7 }, (_, n) => (
          <div key={n} className="h-8 border-b border-dashed border-line" />
        ))}
      </div>

      <div className="mt-3 rounded-lg border border-line p-3 text-[13px]">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Result (tick one)</div>
        <div className="flex flex-wrap gap-x-8 gap-y-2">
          {["Passed QC", "Waiting for parts", "Reject"].map((r) => (
            <span key={r} className="flex items-center gap-2">
              <span className="inline-block h-4 w-4 rounded-sm border border-ink/70" /> {r}
            </span>
          ))}
        </div>
      </div>

      <div className="mt-8 grid grid-cols-2 gap-10">
        <SignLine label="Technician" />
        <SignLine label="Checked by (QC)" />
      </div>
      <div className="mt-6 text-center text-[10px] text-muted">Printed {fmtDateTime(new Date().toISOString())}</div>
    </Card>
  );
}

// ───────────────────────── Delivery note ─────────────────────────

/** One delivery per shipment (items sent back together), newest first. */
function deliveries(o: OrderDetail) {
  const byId = new Map(o.items.map((i) => [i.id, i]));
  return o.shipments.map((s) => ({ key: s.id, at: s.shippedAt, shipment: s, items: s.jobIds.map((id) => byId.get(id)).filter((i): i is OrderItem => !!i) }));
}

/** /orders/[id]/delivery-note: the paper for the box, for one return (?return=<time>, newest by default). */
export function DeliveryNotePage() {
  const { id, allowed, order } = useOrder();
  const picked = useSearchParams().get("return");
  const [choice, setChoice] = useState<string | null>(picked);
  if (!allowed) return <NoAccess />;
  if (order.error) return <ErrorState error={order.error} onRetry={order.reload} />;
  if (!order.data) return <Loading />;
  const o = order.data;
  const all = deliveries(o);
  const back = `/orders/${id}`;
  if (!all.length) {
    return (
      <Shell title="Print delivery note" subtitle={`Order ${o.number}`} back={back}>
        <Card>Nothing has been sent back yet. Press “Return to customer” on the order first, then print the delivery note.</Card>
      </Shell>
    );
  }
  const d = all.find((x) => x.key === choice) ?? all[0];
  // The address the parcel went to on the day; today's address for older returns that did not keep one.
  const customerAddress = d.shipment.address ? d.shipment.address.split(/\r?\n/) : d.shipment.carrier === "pickup" ? [] : addressLines(o.customer);
  const n = all.length - all.indexOf(d);
  return (
    <Shell
      title="Print delivery note"
      subtitle={`Order ${o.number} · ${d.items.length} ${d.items.length === 1 ? "item" : "items"} sent back ${fmtDate(d.at)}`}
      back={back}
      actions={
        all.length > 1 && (
          <Select aria-label="Which return" value={d.key} onChange={(e) => setChoice(e.target.value)} className="h-11" style={{ width: "auto" }}>
            {all.map((x, i) => (
              <option key={x.key} value={x.key}>
                Return {all.length - i}: {fmtDateTime(x.at)} ({x.items.length})
              </option>
            ))}
          </Select>
        )
      }
    >
      <Card className="paper mx-auto w-full max-w-[794px] p-8">
        <div className="flex items-start justify-between gap-6 border-b-2 border-navy pb-4">
          <Sender o={o} />
          <div className="text-right">
            <div className="text-2xl font-bold tracking-wide text-navy">DELIVERY NOTE</div>
            <div className="mt-1 text-[15px] font-semibold">
              {o.number}
              {all.length > 1 ? `-${n}` : ""}
            </div>
            <div className="text-[13px] text-muted">Date {fmtDate(d.at)}</div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Box label="Deliver to">
            <b>{o.customer.name}</b>
            {o.customer.contactName && <div>Attn: {o.customer.contactName}</div>}
            {customerAddress.map((l, i) => (
              <div key={i}>{l}</div>
            ))}
            {o.customer.phone && <div>Tel. {o.customer.phone}</div>}
          </Box>
          <Box label="Shipment">
            <div>Order {o.number}, received {fmtDate(o.receivedAt)}</div>
            {/* Filled from the shipment; blank lines to write on when nothing was recorded yet. */}
            <div className="mt-2">Courier: {d.shipment.carrier ? <b>{CARRIER_LABEL[d.shipment.carrier]}</b> : "______________________________"}</div>
            {d.shipment.carrier !== "pickup" && (
              <>
                <div className="mt-2">Tracking no.: {d.shipment.trackingNo ? <b className="font-mono">{d.shipment.trackingNo}</b> : "__________________________"}</div>
                <div className="mt-2">Boxes: {d.shipment.boxes ? <b>{d.shipment.boxes}</b> : "________"}</div>
              </>
            )}
            {d.shipment.note && <div className="mt-2">Note: {d.shipment.note}</div>}
          </Box>
        </div>

        <table className="mt-5 w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-y border-ink/40 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="py-2 pr-2 font-semibold">#</th>
              <th className="py-2 pr-2 font-semibold">Item</th>
              <th className="py-2 pr-2 font-semibold">Serial number (SN)</th>
              <th className="py-2 pr-2 font-semibold">Job</th>
              <th className="py-2 pr-2 font-semibold">Result</th>
              <th className="py-2 text-center font-semibold">Qty</th>
            </tr>
          </thead>
          <tbody>
            {d.items.map((it, i) => (
              <tr key={it.id} className="border-b border-line align-top">
                <td className="py-2 pr-2">{i + 1}</td>
                <td className="py-2 pr-2">
                  <b>{it.device.model}</b>
                  <div className="text-[11px] text-muted">{DEVICE_KIND_LABEL[it.device.kind]}</div>
                  {it.accessories.length > 0 && (
                    <div className="mt-1 text-[11px]">
                      Returned with it: <Checklist list={it.accessories} />
                    </div>
                  )}
                </td>
                <td className="py-2 pr-2 font-mono">{it.device.serialNo}</td>
                <td className="py-2 pr-2">{it.number}</td>
                <td className="py-2 pr-2">
                  {it.unrepairableReason ? (
                    <>
                      <b className="text-danger">Reject</b>
                      <div className="text-[11px] text-muted">{it.unrepairableReason}</div>
                    </>
                  ) : (
                    <b className="text-success">Repaired</b>
                  )}
                </td>
                <td className="py-2 text-center">1</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5} className="pt-2 text-right font-semibold">
                Total
              </td>
              <td className="pt-2 text-center font-semibold">{d.items.length}</td>
            </tr>
          </tfoot>
        </table>

        <p className="mt-5 text-[12px] text-muted">Please check the items when you receive them, then sign below.</p>

        <div className="mt-10 grid grid-cols-2 gap-10">
          <SignLine label="Sent by" />
          <SignLine label="Received by (customer)" />
        </div>
      </Card>
    </Shell>
  );
}
