"use client";

import { DEVICE_KINDS, DEVICE_KIND_LABEL, JOB_PRIORITIES, JOB_STATUS_LABEL, type DeviceKind, type JobPriority } from "@bmerc/shared";
import Link from "next/link";
import { ApiError } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useDebounced } from "@/lib/use-debounced";
import { fmtDate } from "@/lib/format";
import type { Assignee, DeviceMatch, MinerModel } from "@/lib/types";
import { MinerSpec } from "./miner-spec";
import { Button, Field, Input, Select, Textarea } from "./ui";
import { BoardHistoryNote, useBoardHistory } from "@/components/board-history";
import { PartSerialFields, emptyParts, typedParts, type PartSerials } from "@/components/assembly";
import { useState } from "react";
import { AccessoriesEditor, accessoriesBody, accessoriesText, type AccessoryDraft } from "./accessories";

// One device in an order, as typed at intake. Used when a new order is received and when an item is added
// to an order later, so both forms ask the same questions in the same order.

const PRIORITY_LABEL: Record<JobPriority, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };

export interface ItemDraft {
  key: number;
  kind: DeviceKind;
  model: string;
  serialNo: string;
  hashrateTh: string;
  reportedFault: string;
  priority: JobPriority;
  assigneeId: string;
  /** A whole miner: serials of the parts inside (optional at intake). */
  parts: PartSerials;
  /** What came with it: box, power cord, cables. */
  accessories: AccessoryDraft[];
}

let nextKey = 1;
/** A blank item. With `like`, the next item starts as the same kind of thing (ten boards of one model are common). */
export const newItem = (like?: ItemDraft): ItemDraft => ({
  key: nextKey++,
  kind: like?.kind ?? "miner",
  model: like?.model ?? "",
  serialNo: "",
  hashrateTh: "",
  reportedFault: like?.reportedFault ?? "",
  priority: like?.priority ?? "normal",
  assigneeId: like?.assigneeId ?? "",
  parts: emptyParts(),
  accessories: [],
});

const modelOf = (models: MinerModel[], name: string) => models.find((m) => m.name.toLowerCase() === name.trim().toLowerCase()) ?? null;

/** The item as the API takes it. */
export const itemBody = (d: ItemDraft, models: MinerModel[]) => ({
  kind: d.kind,
  model: d.model.trim(),
  minerModelId: modelOf(models, d.model)?.id ?? null,
  serialNo: d.serialNo.trim(),
  hashrateTh: d.hashrateTh.trim() ? Number(d.hashrateTh) : null,
  reportedFault: d.reportedFault.trim(),
  priority: d.priority,
  assigneeId: d.assigneeId || null,
  ...(d.kind === "miner" && typedParts(d.parts) ? { parts: typedParts(d.parts) } : {}),
  accessories: accessoriesBody(d.accessories),
});

export type ItemErrors = Partial<Record<keyof ItemDraft | "row", string>>;

/**
 * Sort an API error into: messages per item row (a bad field, or "this serial is already in repair"),
 * messages for the order's own fields, and whatever is left for the top of the form.
 */
export function sortErrors(err: unknown): { rows: Record<number, ItemErrors>; fields: Record<string, string>; rest: string | null } {
  const rows: Record<number, ItemErrors> = {};
  const fields: Record<string, string> = {};
  if (!(err instanceof ApiError)) return { rows, fields, rest: err instanceof Error ? err.message : "Something went wrong" };
  if (err.code === "VALIDATION_FAILED" && Array.isArray(err.details)) {
    for (const d of err.details as Array<{ path?: unknown[]; message?: string }>) {
      const [first, index, field] = d.path ?? [];
      if (!d.message) continue;
      if (first === "items" && typeof index === "number") (rows[index] ??= {})[(field as keyof ItemDraft) ?? "row"] ??= d.message;
      else if (first !== undefined) fields[String(first)] ??= d.message;
    }
    return { rows, fields, rest: Object.keys(rows).length || Object.keys(fields).length ? null : err.message };
  }
  const at = (err.details as { item?: unknown } | undefined)?.item;
  if (typeof at === "number") return { rows: { [at]: { row: err.message } }, fields, rest: null };
  return { rows, fields, rest: err.message };
}

export function ItemFields({ item, title, onChange, onRemove, models, assignees, errors = {} }: {
  item: ItemDraft;
  title: string;
  onChange: (patch: Partial<ItemDraft>) => void;
  onRemove?: () => void;
  models: MinerModel[];
  assignees: Assignee[];
  errors?: ItemErrors;
}) {
  const picked = modelOf(models, item.model);
  const listId = `models-${item.key}`;
  return (
    <div className="mb-3 rounded-xl border border-soft bg-[#fafbff] p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <b className="text-sm text-navy">{title}</b>
        {onRemove && (
          <Button type="button" variant="ghost" className="h-8" onClick={onRemove}>
            Remove
          </Button>
        )}
      </div>
      {errors.row && (
        <div role="alert" className="mb-3 rounded-lg bg-[#fde8e8] px-3 py-2 text-sm text-danger">
          {errors.row}
        </div>
      )}
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label="Item received" error={errors.kind}>
          {(id) => (
            <Select id={id} value={item.kind} onChange={(e) => onChange({ kind: e.target.value as DeviceKind })}>
              {DEVICE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {DEVICE_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Model" error={errors.model}>
          {(id) => (
            <>
              <Input id={id} list={listId} placeholder="Pick from the list or type it" value={item.model} onChange={(e) => onChange({ model: e.target.value })} />
              <datalist id={listId}>
                {models.map((m) => (
                  <option key={m.id} value={m.name} />
                ))}
              </datalist>
              {picked && <MinerSpec model={picked} className="mt-1.5" />}
            </>
          )}
        </Field>
        <Field label="Serial number" error={errors.serialNo} hint={`On the sticker on the ${item.kind === "miner" ? "side of the miner" : "part"}. Scan the barcode or type it exactly`}>
          {(id) => <Input id={id} placeholder="e.g. JYZZB3BBCJABG0123" autoComplete="off" value={item.serialNo} autoCapitalize="characters" spellCheck={false} onChange={(e) => onChange({ serialNo: e.target.value.toUpperCase() })} />}
        </Field>
        <Field label="Hashrate (TH/s, optional)" error={errors.hashrateTh}>
          {(id) => <Input id={id} type="number" min={0} step="0.01" inputMode="decimal" value={item.hashrateTh} onChange={(e) => onChange({ hashrateTh: e.target.value })} />}
        </Field>
      </div>
      <SeenBefore kind={item.kind} serial={item.serialNo} />
      <BoardRepairs serial={item.serialNo} />
      {item.kind === "miner" && <PartsInside value={item.parts} onChange={(parts) => onChange({ parts })} />}
      <Accessories value={item.accessories} onChange={(accessories) => onChange({ accessories })} error={errors.accessories} />
      <Field label="Reported fault" error={errors.reportedFault}>
        {(id) => <Textarea id={id} className="h-[68px]" placeholder="What the customer says is wrong with this item" value={item.reportedFault} onChange={(e) => onChange({ reportedFault: e.target.value })} />}
      </Field>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label="Priority" error={errors.priority}>
          {(id) => (
            <Select id={id} value={item.priority} onChange={(e) => onChange({ priority: e.target.value as JobPriority })}>
              {JOB_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Technician" error={errors.assigneeId} hint="You can also assign later on the job board">
          {(id) => (
            <Select id={id} value={assignees.some((a) => a.id === item.assigneeId) ? item.assigneeId : ""} onChange={(e) => onChange({ assigneeId: e.target.value })}>
              <option value="">Unassigned</option>
              {assignees.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.fullName}
                  {a.team ? ` · ${a.team}` : ""} · {a.openJobs} open {a.openJobs === 1 ? "job" : "jobs"}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </div>
  );
}

/**
 * Serials of the boards and PSU inside a whole miner. Optional here: the technician can type them on the job
 * (owner's decision 2026-12-10). Closed until opened, so it does not slow down a quick intake.
 */
function PartsInside({ value, onChange }: { value: PartSerials; onChange: (v: PartSerials) => void }) {
  const typed = Object.values(value).filter((v) => v.trim()).length;
  const [open, setOpen] = useState(typed > 0);
  return (
    <div className="mb-3 rounded-lg border border-line bg-white px-3 py-2">
      <button type="button" className="flex w-full items-center justify-between gap-3 py-1 text-left text-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <b className="text-ink">Serial numbers of the parts inside</b> <span className="text-muted">(optional{typed ? `, ${typed} typed` : ""})</span>
        </span>
        <span className="text-info">{open ? "Hide" : "Add"}</span>
      </button>
      {open && (
        <div className="mt-2">
          <p className="mb-2 text-[13px] text-muted">Pick the part (hashboard, control board or PSU), then scan or type its serial. Add only the parts that came in; the technician can add more on the job.</p>
          <PartSerialFields value={value} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

/**
 * What came in with the device besides it: box, power cord, cables (owner's request 2026-12-11). Optional; closed
 * until opened, and open while any is listed.
 */
function Accessories({ value, onChange, error }: { value: AccessoryDraft[]; onChange: (v: AccessoryDraft[]) => void; error?: string }) {
  const listed = value.filter((r) => r.name.trim()).length;
  const [open, setOpen] = useState(value.length > 0 || !!error);
  return (
    <div className="mb-3 rounded-lg border border-line bg-white px-3 py-2">
      <button type="button" className="flex w-full items-center justify-between gap-3 py-1 text-left text-sm" aria-expanded={open || !!error} onClick={() => setOpen(!open)}>
        <span>
          <b className="text-ink">Accessories received with it</b>{" "}
          <span className="text-muted">(optional{listed ? `, ${listed} listed: ${accessoriesText(accessoriesBody(value))}` : ""})</span>
        </span>
        <span className="text-info">{open ? "Hide" : "Add"}</span>
      </button>
      {(open || !!error) && (
        <div className="mt-2 pb-1">
          <p className="mb-2 text-[13px] text-muted">Box, power cord, cables or anything else that came with it. They are printed on the work order and the delivery note, so they go back with it.</p>
          <AccessoriesEditor value={value} onChange={onChange} error={error} />
        </div>
      )}
    </div>
  );
}

/** Chips replaced on this board in earlier repairs, and a warning when it was repaired a lot (Company settings). */
function BoardRepairs({ serial }: { serial: string }) {
  return <BoardHistoryNote h={useBoardHistory(serial)} before />;
}

/**
 * Warns while typing the serial when this device has been here before: it joins that history (same QR label),
 * and it cannot be received again while one of its jobs is still open.
 */
function SeenBefore({ kind, serial }: { kind: DeviceKind; serial: string }) {
  const typed = useDebounced(serial.trim(), 400);
  const found = useApi<DeviceMatch[]>(typed.length >= 2 ? `/devices/search?serial=${encodeURIComponent(typed)}` : null);
  if (typed.length < 2 || typed !== serial.trim()) return null;
  const d = (found.data ?? []).find((x) => x.kind === kind && x.serialNo.toLowerCase() === typed.toLowerCase());
  if (!d) return null;
  const last = d.jobs[0];
  const open = d.jobs.find((j) => j.status !== "dispatched");
  if (open)
    return (
      <div role="alert" className="mb-4 rounded-lg bg-[#fde8e8] px-4 py-3 text-sm text-danger">
        <b>This device is still in job {open.number}</b> ({JOB_STATUS_LABEL[open.status]}). It cannot be received again until that job is returned to the
        customer.{" "}
        <Link href={`/jobs/${open.id}`} target="_blank" className="font-semibold underline">
          Open {open.number}
        </Link>
      </div>
    );
  return (
    <div role="status" className="mb-4 rounded-lg bg-[#fef3c7] px-4 py-3 text-sm text-ink">
      {/* A part recorded inside a miner has no job of its own: say so instead of "0 jobs" next to "Repaired here before". */}
      {d.jobs.length ? (
        <>
          <b>This device has been here before</b> · {d.jobs.length} {d.jobs.length === 1 ? "job" : "jobs"}
        </>
      ) : (
        <b>This part is already on record from a miner it was inside, but has had no job of its own</b>
      )}
      {last && (
        <>
          , last {last.number} received {fmtDate(last.receivedAt)}
          {last.reportedFault && <> (“{last.reportedFault}”)</>}
        </>
      )}
      . Customer last time: <b>{d.customer.name}</b>{d.customer.name.endsWith(".") ? "" : "."} The new job joins its history{d.qrCode ? " and its QR label stays the same" : ""}.{" "}
      <Link href={`/devices/${d.id}`} target="_blank" className="font-semibold text-info hover:underline">
        See its history
      </Link>
    </div>
  );
}
