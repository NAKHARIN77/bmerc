"use client";

import { WORK_TYPES, WORK_TYPE_LABEL, type WorkType } from "@bmerc/shared";

import { useState } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { usd, type PlatformPlan } from "@/lib/platform";
import { Alert, Button, Card, Chip, ErrorState, Field, Input, Loading, PageHeader, Textarea } from "@/components/ui";
import { OwnerOnly } from "../owner-only";

/** Prototype "Plans": add plans, edit each plan's price and what it includes, with a preview of the pricing cards. */
export function PlansPage() {
  return (
    <OwnerOnly>
      <Plans />
    </OwnerOnly>
  );
}

function Plans() {
  const plans = useApi<PlatformPlan[]>("/platform/plans");
  const [adding, setAdding] = useState(false);
  if (plans.error) return <ErrorState error={plans.error} onRetry={plans.reload} />;
  if (!plans.data) return <Loading />;
  const onSale = plans.data.filter((p) => p.isActive && p.code !== "trial");
  return (
    <>
      <PageHeader
        title="Plans"
        subtitle="Add plans, edit prices and what each plan includes. Changes show on the pricing page and in company subscriptions"
        actions={
          !adding && (
            <Button icon="plus" onClick={() => setAdding(true)}>
              New plan
            </Button>
          )
        }
      />
      {adding && (
        <div className="mb-4">
          <PlanEditor
            plan={null}
            onCancel={() => setAdding(false)}
            saved={() => {
              setAdding(false);
              plans.reload();
            }}
          />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {plans.data.map((p) => (
          <PlanEditor key={`${p.id}:${JSON.stringify(p)}`} plan={p} saved={plans.reload} />
        ))}
      </div>
      <Card className="mt-4">
        <b className="text-base">Preview</b>
        <p className="text-[13px] text-muted">Plans for sale, as shown on the landing page and the company subscription page. Prices exclude VAT. Hidden plans are not shown.</p>
        <div className="mt-3 grid gap-4 lg:grid-cols-3">
          {onSale.map((p) => (
            <div key={p.id} className="rounded-xl border border-soft bg-white p-6">
              <b className="text-lg">{p.name}</b>
              <div className="my-2 text-[28px] font-bold">{usd(p.priceCents)} / month</div>
              <ul className="list-disc pl-[18px] leading-[1.9] text-muted">
                {p.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <div className="mt-3 text-xs text-muted">Used by {p.companies} {p.companies === 1 ? "company" : "companies"}</div>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

const asLimit = (v: string) => (v.trim() === "" || v.trim().toLowerCase() === "none" ? null : Number(v));
const showLimit = (n: number | null) => (n === null ? "" : String(n));
const DEFAULT_WEIGHTS: Record<WorkType, number> = { inspection: 1, chip_replacement: 3, board_repair: 5 };

/** One plan's form. With `plan` null it creates a new plan. */
function PlanEditor({ plan: p, saved, onCancel }: { plan: PlatformPlan | null; saved: () => void; onCancel?: () => void }) {
  const [name, setName] = useState(p?.name ?? "");
  const [price, setPrice] = useState(p ? (p.priceCents / 100).toString() : "");
  const [features, setFeatures] = useState(p ? p.features.join("\n") : "");
  const [jobs, setJobs] = useState(p ? showLimit(p.maxJobsPerMonth) : "");
  const [sites, setSites] = useState(p ? showLimit(p.maxSites) : "");
  const [users, setUsers] = useState(p ? showLimit(p.maxUsers) : "");
  const [active, setActive] = useState(p?.isActive ?? true);
  const [weights, setWeights] = useState<Record<WorkType, string>>(
    () => Object.fromEntries(WORK_TYPES.map((t) => [t, String(p ? p.creditWeights[t] : DEFAULT_WEIGHTS[t])])) as Record<WorkType, string>,
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const required = p?.code === "basic" || p?.code === "trial"; // new companies start on Basic
  const deletable = !!p && !required && p.companies === 0 && p.invoices === 0;

  async function save() {
    if (!name.trim()) return setMsg({ ok: false, text: "Give the plan a name" });
    if (price.trim() === "" || Number.isNaN(Number(price))) return setMsg({ ok: false, text: "Enter a price (0 for a free plan)" });
    setBusy(true);
    setMsg(null);
    const body = {
      name: name.trim(),
      isActive: active,
      priceCents: Math.round(Number(price) * 100),
      features: features.split("\n").map((x) => x.trim()).filter(Boolean),
      maxJobsPerMonth: asLimit(jobs),
      maxSites: asLimit(sites),
      maxUsers: asLimit(users),
      creditWeights: Object.fromEntries(WORK_TYPES.map((t) => [t, Number(weights[t])])),
    };
    try {
      await api(p ? `/platform/plans/${p.id}` : "/platform/plans", { method: p ? "PATCH" : "POST", body });
      setMsg({ ok: true, text: p ? "Saved" : "Plan created" });
      saved();
    } catch (e) {
      const f = e instanceof ApiError ? Object.values(e.fieldErrors())[0] : null;
      setMsg({ ok: false, text: f ?? errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!p || !window.confirm(`Delete the ${p.name} plan? This cannot be undone.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      await api(`/platform/plans/${p.id}`, { method: "DELETE" });
      saved();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
      setBusy(false);
    }
  }

  return (
    <Card className={p ? undefined : "border-2 border-info/40"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-lg">{p ? p.name : "New plan"}</b>
        {p ? (
          <span className="flex items-center gap-2 text-xs text-muted">
            {!p.isActive && <Chip tone="neutral">Hidden</Chip>}
            {p.companies} {p.companies === 1 ? "company" : "companies"} on this plan
          </span>
        ) : (
          <span className="text-xs text-muted">Shown on the landing page and at checkout once created</span>
        )}
      </div>
      <div className="mt-3">
        <div className="grid gap-x-3 sm:grid-cols-[1fr_200px]">
          <Field label="Plan name">{(id) => <Input id={id} value={name} maxLength={60} placeholder="e.g. Enterprise" onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={`Price per month (${p?.currency ?? "USD"}, before VAT)`}>
            {(id) => <Input id={id} type="number" min={0} step="0.01" value={price} placeholder="0 = free" onChange={(e) => setPrice(e.target.value)} />}
          </Field>
        </div>
        <div className="grid gap-x-3 sm:grid-cols-3">
          <Field label="Credits / month" hint="Empty = no limit">
            {(id) => <Input id={id} type="number" min={0} value={jobs} onChange={(e) => setJobs(e.target.value)} />}
          </Field>
          <Field label="Sites" hint="Empty = no limit">
            {(id) => <Input id={id} type="number" min={1} value={sites} onChange={(e) => setSites(e.target.value)} />}
          </Field>
          <Field label="Users" hint="Empty = no limit">
            {(id) => <Input id={id} type="number" min={1} value={users} onChange={(e) => setUsers(e.target.value)} />}
          </Field>
        </div>
        <fieldset className="mb-4">
          <legend className="mb-1.5 text-xs font-medium text-muted">Credits per job, by work type. Changes apply to companies that buy this plan from now on; companies already on it keep their weights.</legend>
          <div className="grid gap-x-3 sm:grid-cols-3">
            {WORK_TYPES.map((t) => (
              <Field key={t} label={WORK_TYPE_LABEL[t]}>
                {(id) => <Input id={id} type="number" min={0} max={100} step={1} value={weights[t]} onChange={(e) => setWeights((w) => ({ ...w, [t]: e.target.value }))} />}
              </Field>
            ))}
          </div>
        </fieldset>
        <Field label="What is included (one line each)">{(id) => <Textarea id={id} className="h-40" value={features} onChange={(e) => setFeatures(e.target.value)} />}</Field>
        <label className={`mb-4 flex items-start gap-2.5 rounded-lg bg-field p-3 text-sm ${p?.code === "basic" ? "opacity-60" : ""}`}>
          <input type="checkbox" className="mt-0.5" checked={active} disabled={p?.code === "basic"} onChange={(e) => setActive(e.target.checked)} />
          <span>
            <b className="text-ink">For sale</b>
            <span className="block text-xs text-muted">
              {p?.code === "basic"
                ? "New companies start on Basic, so it is always for sale."
                : "Shown on the landing page and at checkout. Untick to hide it; companies already on it keep it."}
            </span>
          </span>
        </label>
      </div>
      {msg && !msg.ok && <Alert>{msg.text}</Alert>}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {msg?.ok && <span className="text-sm text-success">{msg.text}</span>}
        {deletable && (
          <Button variant="danger" busy={busy} onClick={remove}>
            Delete plan
          </Button>
        )}
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button busy={busy} onClick={save}>
          {p ? "Save plan" : "Create plan"}
        </Button>
      </div>
    </Card>
  );
}
