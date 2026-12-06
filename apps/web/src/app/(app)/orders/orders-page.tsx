"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApi } from "@/lib/use-api";
import { qs, useDebounced } from "@/lib/use-debounced";
import { useSession } from "@/lib/session";
import { fmtDate } from "@/lib/format";
import type { OrderRow, OrderStatus, OrderSummary, Page, Site } from "@/lib/types";
import { NoAccess } from "@/components/app-shell";
import { InvoiceCell, ORDER_STATUS_LABEL, OrderStatusChip, itemsLabel } from "@/components/order-bits";
import { ButtonLink, CellLink, ErrorState, Kpi, KpiRow, Loading, PageHeader, Pager, Pills, SearchBar, Select, Table, type Column } from "@/components/ui";

const LIMIT = 20;
type Filter = "all" | OrderStatus | "unpaid";

/** Every order: what each customer sent in, how far it is, and whether it is billed and paid. */
export function OrdersPage() {
  const { can } = useSession();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [siteId, setSiteId] = useState("");
  const [page, setPage] = useState(1);
  const search = useDebounced(q.trim());

  const allowed = can("company_admin", "site_manager", "head_technician");
  const seesMoney = can("company_admin", "site_manager");
  const sites = useApi<Site[]>(allowed ? "/sites" : null);
  const summary = useApi<OrderSummary>(allowed ? `/orders/summary${qs({ siteId })}` : null);
  const orders = useApi<Page<OrderRow>>(
    allowed ? `/orders${qs({ q: search, status: filter === "all" || filter === "unpaid" ? "" : filter, unpaid: filter === "unpaid" ? "true" : "", siteId, page, limit: LIMIT })}` : null,
  );
  if (!allowed) return <NoAccess />;

  const s = summary.data;
  const manySites = (sites.data?.length ?? 0) > 1;
  const filters: Array<{ value: Filter; label: string }> = [
    { value: "all", label: "All" },
    ...(["in_progress", "ready", "returned"] as const).map((v) => ({ value: v, label: ORDER_STATUS_LABEL[v] })),
    ...(seesMoney ? [{ value: "unpaid" as const, label: "Waiting for payment" }] : []),
  ];
  const columns: Array<Column<OrderRow>> = [
    { header: "Order", className: "whitespace-nowrap", cell: (o) => <CellLink href={`/orders/${o.id}`}>{`${o.number} · ${o.customer.name}`}</CellLink> },
    { header: "Items", cell: (o) => `${itemsLabel(o.items)} (${o.models.slice(0, 2).join(", ")}${o.models.length > 2 ? "…" : ""})` },
    { header: "Finished", cell: (o) => `${o.finished} of ${o.items}` },
    { header: "Received", className: "whitespace-nowrap", cell: (o) => fmtDate(o.receivedAt) },
    ...(manySites ? [{ header: "Site", cell: (o: OrderRow) => o.site.name }] : []),
    ...(seesMoney ? [{ header: "Invoice", cell: (o: OrderRow) => <InvoiceCell invoice={o.invoice} /> }] : []),
    { header: "Status", className: "whitespace-nowrap", cell: (o) => <OrderStatusChip status={o.status} /> },
  ];

  return (
    <>
      <PageHeader
        title="Orders"
        subtitle="What customers sent in. One order holds every item from one delivery, and is billed with one invoice."
        actions={<ButtonLink href="/orders/new">+ New order</ButtonLink>}
      />
      <KpiRow>
        <Kpi label="In progress" value={s?.inProgress ?? "—"} caption="At least one item still on the bench" tone="info" icon="wrench" />
        <Kpi label="Ready to return" value={s?.ready ?? "—"} caption="Every item finished, waiting to go back" tone="success" icon="truck" />
        {seesMoney ? (
          <Kpi label="Waiting for payment" value={s?.unpaid ?? "—"} caption="Invoice sent, not fully paid" tone="warn" icon="dollar" />
        ) : (
          <Kpi label="All orders" value={s?.total ?? "—"} caption="Open and returned" icon="list" />
        )}
      </KpiRow>

      <SearchBar
        value={q}
        onChange={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder="Search order, job number, serial or customer"
      >
        {manySites && (
          <div className="w-full sm:w-[180px]">
            <Select
              aria-label="Site"
              value={siteId}
              onChange={(e) => {
                setSiteId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All sites</option>
              {sites.data!.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </SearchBar>
      <Pills
        label="Order status"
        options={filters}
        value={filter}
        onChange={(v) => {
          setFilter(v);
          setPage(1);
        }}
      />

      {orders.error ? (
        <ErrorState error={orders.error} onRetry={orders.reload} />
      ) : !orders.data ? (
        <Loading />
      ) : (
        <>
          <Table
            rows={orders.data.items}
            rowKey={(o) => o.id}
            onRowClick={(o) => router.push(`/orders/${o.id}`)}
            empty={search || filter !== "all" || siteId ? "No orders match these filters" : "No orders yet. Receive what a customer sent with “New order”."}
            columns={columns}
          />
          <Pager page={orders.data.page} limit={orders.data.limit} total={orders.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}
