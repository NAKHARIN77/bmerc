"use client";

import type { InvoiceBrief, OrderStatus, RepairInvoiceStatus } from "@/lib/types";
import { Chip } from "./ui";

// Words and chips for orders, used by the order list, the order page, the customer page and the job page,
// so an order reads the same everywhere.

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = { in_progress: "In progress", ready: "Ready to return", returned: "Returned" };
const ORDER_TONE: Record<OrderStatus, "info" | "success" | "neutral"> = { in_progress: "info", ready: "success", returned: "neutral" };
export const OrderStatusChip = ({ status }: { status: OrderStatus }) => <Chip tone={ORDER_TONE[status]}>{ORDER_STATUS_LABEL[status]}</Chip>;

export const INVOICE_STATUS_LABEL: Record<RepairInvoiceStatus, string> = { unpaid: "Unpaid", partial: "Part paid", paid: "Paid", void: "Void" };
const INVOICE_TONE: Record<RepairInvoiceStatus, "warn" | "info" | "success" | "neutral"> = { unpaid: "warn", partial: "info", paid: "success", void: "neutral" };
export const InvoiceStatusChip = ({ status }: { status: RepairInvoiceStatus }) => <Chip tone={INVOICE_TONE[status]}>{INVOICE_STATUS_LABEL[status]}</Chip>;

export const money = (cents: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);

/** "RI-2026-0042 · ฿2,140.00" with its payment chip, or "Not billed". */
export function InvoiceCell({ invoice }: { invoice: InvoiceBrief | null }) {
  if (!invoice) return <span className="text-muted">Not billed</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span>{money(invoice.totalCents, invoice.currency)}</span>
      <InvoiceStatusChip status={invoice.status} />
    </span>
  );
}

export const itemsLabel = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
