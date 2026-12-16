"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import type { CustomerDetail, JobRow, JobSummary, OrderRow, Page } from "@/lib/types";
import { fmtDate } from "@/lib/format";
import { InvoiceCell, OrderStatusChip, itemsLabel } from "@/components/order-bits";
import { ShippingCard } from "@/components/shipping-address";
import { NoAccess } from "@/components/app-shell";
import { StatusChip } from "@/components/chips";
import { Alert, Button, ButtonLink, Card, CellLink, ErrorState, Kpi, KpiRow, Loading, PageHeader, SectionTitle, Table } from "@/components/ui";

export function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const router = useRouter();
  const allowed = can("company_admin", "site_manager", "head_technician");
  const customer = useApi<CustomerDetail>(allowed ? `/customers/${id}` : null);
  const summary = useApi<JobSummary>(allowed ? `/jobs/summary?customerId=${id}` : null);
  const jobs = useApi<Page<JobRow>>(allowed ? `/jobs?customerId=${id}&limit=100` : null);
  const orders = useApi<Page<OrderRow>>(allowed ? `/orders?customerId=${id}&limit=100` : null);
  const seesMoney = can("company_admin", "site_manager");
  const [error, setError] = useState<string | null>(null);

  if (!allowed) return <NoAccess />;
  const back = (
    <ButtonLink href="/customers" variant="secondary">
      Back to customers
    </ButtonLink>
  );
  if (customer.error) {
    return (
      <>
        <PageHeader title="Customer" actions={back} />
        <ErrorState error={customer.error} onRetry={customer.reload} />
      </>
    );
  }
  if (!customer.data) return <Loading />;
  const c = customer.data;
  const canDelete = can("company_admin") && c.devices.length === 0;

  async function remove() {
    if (!window.confirm(`Delete ${c.name}? This cannot be undone.`)) return;
    try {
      await api(`/customers/${c.id}`, { method: "DELETE" });
      router.replace("/customers");
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <PageHeader
        title={c.name}
        subtitle={["Customer", c.email, "Sends devices in; no login"].filter(Boolean).join(" · ")}
        actions={
          <>
            {back}
            {can("company_admin") && (
              <ButtonLink href={`/customers/${c.id}/edit`} variant="secondary">
                Edit customer
              </ButtonLink>
            )}
            {can("company_admin", "site_manager", "head_technician") && <ButtonLink href={`/orders/new?customer=${c.id}`}>+ New order</ButtonLink>}
            {canDelete && (
              <Button variant="danger" onClick={remove}>
                Delete
              </Button>
            )}
          </>
        }
      />
      {error && <Alert>{error}</Alert>}
      <KpiRow>
        <Kpi label="Jobs" value={summary.data?.total ?? "—"} caption="All repair jobs" />
        <Kpi label="Open jobs" value={summary.data?.open ?? "—"} caption="Not yet passed QC" tone="warn" />
        <Kpi label="Country" value={c.country ?? "—"} caption="Customer location" tone="info" />
      </KpiRow>
      <Card className="mb-4">
        <b className="text-base">Contact</b>
        <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <ContactItem label="Contact person">{c.contactName}</ContactItem>
          <ContactItem label="Phone">{c.phone && <a className="font-semibold text-info hover:underline" href={`tel:${c.phone.replace(/[^+\d]/g, "")}`}>{c.phone}</a>}</ContactItem>
          <ContactItem label="Email">{c.email && <a className="font-semibold text-info hover:underline" href={`mailto:${c.email}`}>{c.email}</a>}</ContactItem>
          <ContactItem label="Country">{c.country}</ContactItem>
        </dl>
      </Card>
      <ShippingCard customer={c} canEdit={can("company_admin")} />
      {c.trackingUrl && <TrackingLinkCard url={c.trackingUrl} email={c.email} />}
      <SectionTitle className="mt-6">Orders</SectionTitle>
      {orders.error ? (
        <ErrorState error={orders.error} onRetry={orders.reload} />
      ) : !orders.data ? (
        <Loading />
      ) : (
        <Table
          rows={orders.data.items}
          rowKey={(o) => o.id}
          onRowClick={(o) => router.push(`/orders/${o.id}`)}
          empty="No orders from this customer at your sites yet"
          columns={[
            { header: "Order", className: "whitespace-nowrap", cell: (o) => <CellLink href={`/orders/${o.id}`}>{o.number}</CellLink> },
            { header: "Items", cell: (o) => `${itemsLabel(o.items)}, ${o.finished} finished` },
            { header: "Received", className: "whitespace-nowrap", cell: (o) => `${fmtDate(o.receivedAt)} at ${o.site.name}` },
            ...(seesMoney ? [{ header: "Invoice", cell: (o: OrderRow) => <InvoiceCell invoice={o.invoice} /> }] : []),
            { header: "Status", className: "whitespace-nowrap", cell: (o) => <OrderStatusChip status={o.status} /> },
          ]}
        />
      )}
      <SectionTitle className="mt-6">Every item sent in</SectionTitle>
      {jobs.error ? (
        <ErrorState error={jobs.error} onRetry={jobs.reload} />
      ) : !jobs.data ? (
        <Loading />
      ) : (
        <Table
          rows={jobs.data.items}
          rowKey={(j) => j.id}
          onRowClick={(j) => router.push(`/jobs/${j.id}`)}
          empty="No jobs for this customer that you can see"
          columns={[
            { header: "Job", className: "whitespace-nowrap", cell: (j) => <CellLink href={`/jobs/${j.id}`}>{j.number}</CellLink> },
            { header: "Device", cell: (j) => j.device.model },
            { header: "Order", className: "whitespace-nowrap", cell: (j) => j.order.number },
            { header: "Received at site", cell: (j) => j.site.name },
            { header: "Status", className: "whitespace-nowrap", cell: (j) => <StatusChip status={j.status} /> },
            { header: "Technician", className: "whitespace-nowrap", cell: (j) => j.assignee?.fullName ?? "Unassigned" },
          ]}
        />
      )}
    </>
  );
}

function ContactItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-ink">{children || "—"}</dd>
    </div>
  );
}

/**
 * The customer's one tracking link (owner's request 2026-12-16): every open order and those sent back lately. It is
 * in every status email; to stop an old link, use Make a new link on any of their orders.
 */
function TrackingLinkCard({ url, email }: { url: string; email: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <b className="text-base">Tracking link</b>
          <p className="mt-1 text-sm text-muted">
            One link for all of this customer&apos;s orders. It is in every status email{email ? ` to ${email}` : ""}. To stop an old link, press Make a new link on any of their orders.
          </p>
        </div>
        <span className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            icon="clipboard"
            onClick={() => void navigator.clipboard?.writeText(url).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)))}
          >
            {copied ? "Copied" : "Copy link"}
          </Button>
          <ButtonLink href={url} variant="secondary" icon="eye">
            Open
          </ButtonLink>
        </span>
      </div>
    </Card>
  );
}
