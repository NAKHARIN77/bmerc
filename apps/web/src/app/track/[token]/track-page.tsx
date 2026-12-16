"use client";

import { countries, DEVICE_KIND_LABEL } from "@bmerc/shared";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { fmtDate, fmtDateTime } from "@/lib/format";
import type { TrackingOrder, TrackingPage } from "@/lib/types";

type Item = TrackingOrder["items"][number];
type Load = { state: "loading" } | { state: "error"; notFound: boolean } | { state: "ok"; data: TrackingPage; at: Date };

/** How each item looks, in the customer's words. Colors carry a word too, never color alone. */
const TONE: Record<Item["status"], string> = {
  todo: "bg-soft text-navy",
  in_repair: "bg-[#e0f2fe] text-info",
  waiting_parts: "bg-[#fef3c7] text-warn",
  qc_passed: "bg-[#d1fae5] text-success",
  unrepairable: "bg-[#fde8e8] text-danger",
  dispatched: "bg-navy text-white",
};

/** /track/[token]: what the customer sees. Everything comes from GET /track/:token, which shows nothing internal. */
export function TrackPage() {
  const { token } = useParams<{ token: string }>();
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const fetchPage = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/track/${encodeURIComponent(token)}`, { cache: "no-store", credentials: "omit" });
      if (!res.ok) return setLoad({ state: "error", notFound: res.status === 404 || res.status === 400 });
      setLoad({ state: "ok", data: (await res.json()) as TrackingPage, at: new Date() });
    } catch {
      setLoad({ state: "error", notFound: false });
    }
  }, [token]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once on open
    void fetchPage();
  }, [fetchPage]);

  return (
    <div className="min-h-screen bg-page">
      <main className="mx-auto max-w-[760px] px-4 py-8 sm:px-6 sm:py-12">
        {load.state === "loading" && <p className="py-20 text-center text-muted">Loading…</p>}
        {load.state === "error" && (
          <div className="rounded-xl bg-white p-8 text-center shadow-[0_1px_2px_rgba(0,0,0,.05)]">
            <h1 className="text-xl font-semibold text-navy">{load.notFound ? "This tracking link does not work" : "Could not load the page"}</h1>
            <p className="mt-2 text-muted">
              {load.notFound ? "Check that you opened the whole link from the email. If it still does not work, reply to the email from the repair center." : "Check your connection, then try again."}
            </p>
            {!load.notFound && (
              <button onClick={() => void fetchPage()} className="mt-5 h-11 rounded-lg bg-primary px-5 text-sm font-semibold text-white hover:bg-navy">
                Try again
              </button>
            )}
          </div>
        )}
        {load.state === "ok" && <Tracking data={load.data} at={load.at} onReload={() => void fetchPage()} />}
      </main>
    </div>
  );
}

const FINISHED: Array<Item["status"]> = ["qc_passed", "unrepairable", "dispatched"];
const isBack = (o: TrackingOrder) => o.items.length > 0 && o.items.every((i) => i.status === "dispatched");

/** Every order on the link (one per customer since 2026-12-16), newest first; bills stay per order. */
function Tracking({ data: d, at, onReload }: { data: TrackingPage; at: Date; onReload: () => void }) {
  const many = d.scope === "customer";
  // The repair center's address: from the newest order (orders of one customer usually share a site).
  const site = d.orders[0]?.site;
  const country = site?.country ? (countries().find((c) => c.code === site.country)?.name ?? site.country) : null;
  const place = site ? [site.address, site.province, country].filter(Boolean).join(", ") : "";
  const open = d.orders.filter((o) => !isBack(o)).length;
  return (
    <>
      <header className="mb-6">
        <div className="text-sm font-semibold uppercase tracking-wide text-muted">Repair tracking</div>
        <h1 className="mt-1 text-2xl font-bold text-navy sm:text-3xl">{d.company}</h1>
        <p className="mt-1 text-sm text-muted">
          {d.customer}
          {many && d.orders.length > 0 && ` · ${d.orders.length} ${d.orders.length === 1 ? "order" : "orders"}${open ? `, ${open} in progress` : ""}`}
        </p>
      </header>

      {d.orders.length === 0 && (
        <section className="rounded-xl bg-white p-8 text-center shadow-[0_1px_2px_rgba(0,0,0,.05)]">
          <b className="text-ink">No repairs in progress</b>
          <p className="mt-1 text-sm text-muted">Orders sent back more than {d.recentDays} days ago are not shown. New orders appear here as soon as we receive them.</p>
        </section>
      )}

      <div className="flex flex-col gap-8">
        {/* Orders still in progress first, then those sent back in full (folded); newest first within each. */}
        {[...d.orders.filter((o) => !isBack(o)), ...d.orders.filter(isBack)].map((o) => (
          <OrderBlock key={o.number} o={o} fold={many && d.orders.length > 1} />
        ))}
      </div>

      <footer className="mt-8 border-t border-line pt-5 text-sm text-muted">
        <div className="font-semibold text-ink">{d.company}</div>
        {site && (
          <div>
            {site.name}
            {place ? ` · ${place}` : ""}
          </div>
        )}
        <p className="mt-2">
          Questions about a repair? {d.contactEmail ? <>Email <a className="font-semibold text-info hover:underline" href={`mailto:${d.contactEmail}`}>{d.contactEmail}</a> or reply to our email.</> : "Reply to our email."}
        </p>
        <p className="mt-3 flex flex-wrap items-center gap-x-2 text-xs text-neutral">
          Updated {fmtDateTime(at.toISOString())}.
          <button onClick={onReload} className="font-semibold text-info hover:underline">
            Refresh
          </button>
          <span>
            ·{" "}
            {many
              ? `This page shows your orders in progress and those sent back in the last ${d.recentDays} days. Please do not share the link.`
              : "This page shows only this order. Please do not share the link."}
          </span>
        </p>
      </footer>
    </>
  );
}

/**
 * One order: how far it is, then each item. An order sent back in full is folded to one line (owner's choice
 * 2026-12-16), so the orders still in progress stand out; a tap opens it.
 */
function OrderBlock({ o, fold }: { o: TrackingOrder; fold: boolean }) {
  const n = o.items.length;
  const finished = o.items.filter((i) => FINISHED.includes(i.status)).length;
  const back = o.items.filter((i) => i.status === "dispatched").length;
  const allBack = fold && n > 0 && back === n;
  const [open, setOpen] = useState(false);
  if (allBack && !open) {
    const lastBack = o.items.map((i) => i.dates.returned).filter((d): d is string => !!d).sort().pop();
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={false}
        className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-5 py-3.5 text-left shadow-[0_1px_2px_rgba(0,0,0,.05)] transition-colors hover:bg-soft"
      >
        <span className="min-w-0">
          <b className="text-ink">Order {o.number}</b>
          <span className="text-sm text-muted">
            {" "}
            · {n === 1 ? "1 item" : `${n} items`} · all sent back{lastBack ? ` ${fmtDate(lastBack)}` : ""}
          </span>
        </span>
        <span className="flex items-center gap-2 text-sm font-semibold text-info">
          <span className="rounded-full bg-navy px-2.5 py-0.5 text-xs font-semibold text-white">Sent back</span>
          Show
        </span>
      </button>
    );
  }
  return (
    <section aria-label={`Order ${o.number}`}>
      <div className="mb-3 rounded-xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,.05)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-lg font-semibold text-ink">Order {o.number}</div>
            <div className="text-sm text-muted">
              Received {fmtDate(o.receivedAt)} · {n === 1 ? "1 item" : `${n} items`}
            </div>
          </div>
          <div className="text-sm sm:text-right">
            <b className="text-ink">
              {finished} of {n} finished
            </b>
            {back > 0 && <div className="text-muted">{back === n ? "All sent back" : `${back} sent back`}</div>}
            {allBack && (
              <button type="button" onClick={() => setOpen(false)} className="mt-1 text-sm font-semibold text-info hover:underline">
                Hide
              </button>
            )}
          </div>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuemin={0} aria-valuemax={n} aria-valuenow={finished} aria-label="Items finished">
          <div className="h-full rounded-full bg-success" style={{ width: `${n ? (finished / n) * 100 : 0}%` }} />
        </div>
      </div>
      <div className="flex flex-col gap-3">
        {o.items.map((it, i) => (
          <ItemCard key={it.number} it={it} index={i + 1} />
        ))}
      </div>
    </section>
  );
}

function ItemCard({ it, index }: { it: Item; index: number }) {
  const rejected = it.result === "rejected";
  // Four steps for every item. "Waiting for parts" is a pause inside Repairing; the third step says how it ended.
  const steps = [
    { label: "Received", at: it.dates.received, done: true },
    { label: it.status === "waiting_parts" ? "Waiting for parts" : "Repairing", at: it.dates.repairing, done: it.status !== "todo" },
    { label: rejected ? "Cannot be repaired" : "Repaired", at: it.dates.finished, done: FINISHED.includes(it.status) },
    { label: "Sent back", at: it.dates.returned, done: it.status === "dispatched" },
  ];
  const current = steps.filter((s) => s.done).length - 1;
  return (
    <article className="rounded-xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,.05)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-muted">Item {index}</div>
          <div className="font-semibold text-ink">{it.model}</div>
          <div className="text-sm text-muted">
            {DEVICE_KIND_LABEL[it.kind]} · SN <span className="font-mono">{it.serialNo}</span> · Job {it.number}
          </div>
        </div>
        <span className={`rounded-full px-3 py-1 text-sm font-semibold ${TONE[it.status]}`}>{it.stage}</span>
      </div>

      <ol className="mt-4 grid grid-cols-4" aria-label="Progress">
        {steps.map((s, i) => {
          const bad = rejected && i === 2;
          const pause = it.status === "waiting_parts" && i === 1;
          const dot = !s.done ? "border-line bg-white" : bad ? "border-danger bg-danger" : pause ? "border-warn bg-warn" : "border-success bg-success";
          return (
            <li key={s.label} className="flex flex-col items-center px-0.5 text-center" aria-current={i === current ? "step" : undefined}>
              {/* The line runs from the step before to this dot, through the middle of both. */}
              <div className="relative flex h-4 w-full items-center justify-center" aria-hidden>
                {i > 0 && <span className={`absolute right-1/2 top-1/2 h-0.5 w-full -translate-y-1/2 ${s.done ? "bg-success" : "bg-line"}`} />}
                <span className={`relative z-[1] h-4 w-4 rounded-full border-2 ${dot}`} />
              </div>
              <span className={`mt-1.5 text-[12px] leading-tight sm:text-[13px] ${i === current ? "font-semibold text-ink" : s.done ? "text-ink" : "text-neutral"}`}>{s.label}</span>
              <span className="text-[11px] text-muted">{s.done && s.at ? fmtDate(s.at) : ""}</span>
            </li>
          );
        })}
      </ol>

      {rejected && it.reason && (
        <p className="mt-4 rounded-lg bg-[#fde8e8] px-3 py-2 text-sm text-danger">
          <b>Why it cannot be repaired:</b> {it.reason}
        </p>
      )}
      {it.shipment?.carrier && (
        <p className="mt-4 rounded-lg bg-soft px-3 py-2 text-sm text-ink">
          {it.shipment.trackingNo ? (
            <>
              Sent by <b>{it.shipment.carrier}</b>, tracking number <span className="font-mono font-semibold">{it.shipment.trackingNo}</span>
              {it.shipment.trackUrl && (
                <>
                  {" · "}
                  <a href={it.shipment.trackUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-info hover:underline">
                    Follow the parcel ↗
                  </a>
                </>
              )}
            </>
          ) : (
            <>
              {it.shipment.carrier === "Picked up by the customer" ? "Picked up." : <>Sent by <b>{it.shipment.carrier}</b>. We will add the tracking number soon.</>}
            </>
          )}
        </p>
      )}
      {it.status === "waiting_parts" && <p className="mt-4 rounded-lg bg-[#fef3c7] px-3 py-2 text-sm text-warn">We are waiting for a part for this item. It may take a little longer.</p>}
    </article>
  );
}
