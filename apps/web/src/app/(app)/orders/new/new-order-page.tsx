"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import type { Assignee, CustomerRow, MinerModel, Page, Site } from "@/lib/types";
import { NoAccess } from "@/components/app-shell";
import { ItemFields, itemBody, newItem, sortErrors, type ItemDraft, type ItemErrors } from "@/components/order-item-fields";
import { itemsLabel } from "@/components/order-bits";
import { Alert, Button, ButtonLink, Card, Field, Input, Loading, PageHeader, Select, Textarea } from "@/components/ui";

/** Receive what a customer sent: pick the customer and site once, then list every item in the delivery. */
export function NewOrderPage() {
  const { can } = useSession();
  const allowed = can("company_admin", "site_manager", "head_technician");
  const customers = useApi<Page<CustomerRow>>(allowed ? "/customers?limit=100" : null);
  const sites = useApi<Site[]>(allowed ? "/sites" : null);
  if (!allowed) return <NoAccess />;
  if (!customers.data || !sites.data) return <Loading />;
  const open = sites.data.filter((s) => s.status !== "inactive");
  return <OrderForm customers={customers.data.items} sites={open} />;
}

function OrderForm({ customers, sites }: { customers: CustomerRow[]; sites: Site[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const { can } = useSession();
  const [customerId, setCustomerId] = useState(customers.find((c) => c.id === params.get("customer"))?.id ?? customers[0]?.id ?? "");
  const [siteId, setSiteId] = useState(sites.find((x) => x.id === params.get("site"))?.id ?? sites[0]?.id ?? "");
  const [note, setNote] = useState("");
  // The tracking link goes to the customer's email, so a customer saved without one gets it here.
  // Admins and site managers see the email in the list; others learn it is missing from the API.
  const [customerEmail, setCustomerEmail] = useState("");
  const [askedEmailFor, setAskedEmailFor] = useState<string | null>(null);
  const picked = customers.find((c) => c.id === customerId);
  const needEmail = picked?.email === null || askedEmailFor === customerId;
  const [items, setItems] = useState<ItemDraft[]>(() => [newItem()]);
  const models = useApi<MinerModel[]>("/miner-models");
  const assignees = useApi<Assignee[]>(siteId ? `/jobs/assignees?siteId=${siteId}` : null);
  const [rows, setRows] = useState<Record<number, ItemErrors>>({});
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const back = params.get("customer") ? `/customers/${params.get("customer")}` : "/orders";

  const change = (key: number, patch: Partial<ItemDraft>) => setItems((list) => list.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setRows({});
    setFields({});
    try {
      const order = await api<{ id: string }>("/orders", {
        method: "POST",
        body: {
          customerId,
          siteId,
          ...(needEmail && customerEmail.trim() ? { customerEmail: customerEmail.trim() } : {}),
          note: note.trim() || null,
          items: items.map((it) => itemBody(it, models.data ?? [])),
        },
      });
      router.replace(`/orders/${order.id}?received=1`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "CUSTOMER_EMAIL_REQUIRED") {
        setAskedEmailFor(customerId);
        setFields({ customerEmail: "Add the customer's email. The tracking link is sent there." });
        setError(null);
        setBusy(false);
        return;
      }
      const sorted = sortErrors(err);
      setRows(sorted.rows);
      setFields(sorted.fields);
      const bad = Object.keys(sorted.rows).map((i) => Number(i) + 1);
      setError(sorted.rest ?? (bad.length ? `Check item ${bad.join(", ")}. Nothing was received yet.` : Object.keys(sorted.fields).length ? "Check the customer and site." : null));
      setBusy(false);
    }
  }

  if (customers.length === 0) {
    return (
      <>
        <PageHeader title="New order" subtitle="Receive what a customer sent to the repair center" />
        <p className="text-muted">
          Add a customer first.{" "}
          {can("company_admin") ? (
            <Link className="font-semibold text-info" href="/customers/new">
              Add customer
            </Link>
          ) : (
            "Ask a company admin to add one."
          )}
        </p>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="New order"
        subtitle="Receive what a customer sent. List every item in the delivery: each one becomes a job for a technician."
        actions={
          <ButtonLink href={back} variant="secondary">
            Cancel
          </ButtonLink>
        }
      />
      <form onSubmit={submit} noValidate className="max-w-[860px]">
        <Card className="mb-4">
          <b className="mb-3 block text-base">1. Customer and site</b>
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Field label="Customer" error={fields.customerId}>
              {(id) => (
                <Select id={id} value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Received at site" error={fields.siteId}>
              {(id) => (
                <Select
                  id={id}
                  value={siteId}
                  onChange={(e) => {
                    setSiteId(e.target.value);
                    // Technicians belong to a site, so a pick made for the old site no longer applies.
                    setItems((list) => list.map((it) => ({ ...it, assigneeId: "" })));
                  }}
                  required
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          {needEmail && (
            <Field
              label={`Customer email (${picked?.name ?? "customer"} has none yet)`}
              error={fields.customerEmail}
              hint="Required. Saved on the customer. The tracking link and repair updates are sent here."
            >
              {(id) => (
                <Input id={id} type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder="name@company.com" required autoComplete="off" />
              )}
            </Field>
          )}
          <Field label="Note for the whole order (optional)" error={fields.note}>
            {(id) => <Textarea id={id} className="h-[68px]" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Customer picks up on Friday. Call before any part over 2,000." />}
          </Field>
        </Card>

        <Card className="mb-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <b className="text-base">2. Items in this order</b>
            <span className="text-sm text-muted">{itemsLabel(items.length)}</span>
          </div>
          {items.map((it, i) => (
            <ItemFields
              key={it.key}
              item={it}
              title={`Item ${i + 1}`}
              onChange={(patch) => change(it.key, patch)}
              onRemove={items.length > 1 ? () => setItems((list) => list.filter((x) => x.key !== it.key)) : undefined}
              models={models.data ?? []}
              assignees={assignees.data ?? []}
              errors={rows[i]}
            />
          ))}
          <Button type="button" variant="secondary" disabled={items.length >= 50} onClick={() => setItems((list) => [...list, newItem(list[list.length - 1])])}>
            + Add another item
          </Button>
          <p className="mt-2 text-xs text-muted">A new item starts as a copy of the one above (model, fault, technician). Only the serial number is left to fill in.</p>
        </Card>

        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2.5">
          <ButtonLink href={back} variant="secondary">
            Cancel
          </ButtonLink>
          <Button type="submit" busy={busy}>
            {`Receive order (${itemsLabel(items.length)})`}
          </Button>
        </div>
      </form>
    </>
  );
}
