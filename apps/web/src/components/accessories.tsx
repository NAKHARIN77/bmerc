"use client";

import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import type { Accessory } from "@/lib/types";
import { Alert, Button, Input } from "./ui";

// Accessories received with an item (owner's request 2026-12-11): the box, power cord, cables and anything else the
// customer sent along with the device. Typed at intake, corrected on the job until it goes back, printed on the work
// order and the delivery note so everything is returned with the device.

/** One tap adds these; anything else is typed. */
export const ACCESSORY_SUGGESTIONS = ["Box", "Power cord", "Network cable", "Fan", "Fan grille", "PSU cable", "Foam / padding", "Bag"];

export interface AccessoryDraft {
  key: number;
  name: string;
  qty: string;
}

let nextKey = 1;
export const accessoryDraft = (name = "", qty = 1): AccessoryDraft => ({ key: nextKey++, name, qty: String(qty) });
export const draftsOf = (list: Accessory[]) => list.map((a) => accessoryDraft(a.name, a.qty));

/** The list as the API takes it: rows with a name, quantity 1 when left empty. */
export const accessoriesBody = (rows: AccessoryDraft[]): Accessory[] =>
  rows.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), qty: Math.max(1, Math.round(Number(r.qty) || 1)) }));

/** "Box, Power cord × 2". */
export const accessoriesText = (list: Accessory[]) => list.map((a) => (a.qty > 1 ? `${a.name} × ${a.qty}` : a.name)).join(", ");

/** Quick-add buttons and one row per accessory (name, quantity, remove). */
export function AccessoriesEditor({ value, onChange, error }: { value: AccessoryDraft[]; onChange: (v: AccessoryDraft[]) => void; error?: string }) {
  const has = (name: string) => value.some((r) => r.name.trim().toLowerCase() === name.toLowerCase());
  const add = (name: string) => {
    const at = value.findIndex((r) => r.name.trim().toLowerCase() === name.toLowerCase() && name);
    if (at >= 0) onChange(value.map((r, i) => (i === at ? { ...r, qty: String((Number(r.qty) || 1) + 1) } : r)));
    else onChange([...value, accessoryDraft(name)]);
  };
  const set = (key: number, patch: Partial<AccessoryDraft>) => onChange(value.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">Quick add:</span>
        {ACCESSORY_SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => add(s)}
            className={`rounded-full border px-3 py-1 text-[13px] ${has(s) ? "border-primary bg-primary/10 font-semibold text-primary" : "border-line bg-white text-ink hover:bg-soft"}`}
          >
            {has(s) ? "+1 " : "+ "}
            {s}
          </button>
        ))}
      </div>
      {value.length > 0 && (
        <div className="mt-3 space-y-2">
          {value.map((r) => (
            <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_5.5rem_auto] items-center gap-2">
              <Input aria-label="Accessory" placeholder="e.g. Power cord" maxLength={80} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} />
              <Input aria-label="Quantity" type="number" min={1} max={999} step={1} inputMode="numeric" value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })} />
              <Button type="button" variant="ghost" className="h-10" onClick={() => onChange(value.filter((x) => x.key !== r.key))} aria-label={`Remove ${r.name || "accessory"}`}>
                Remove
              </Button>
            </div>
          ))}
        </div>
      )}
      <button type="button" onClick={() => add("")} className="mt-2 text-sm font-semibold text-info hover:underline">
        + Other accessory
      </button>
      {error && (
        <p className="mt-1 text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** On the job: what came with the device, and (for the staff who receive orders) a way to correct it. */
export function JobAccessories({ jobId, list, canEdit, onSaved }: { jobId: string; list: Accessory[]; canEdit: boolean; onSaved: () => void }) {
  const [rows, setRows] = useState<AccessoryDraft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!rows) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/jobs/${jobId}/accessories`, { method: "PUT", body: accessoriesBody(rows) });
      setRows(null);
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (rows) {
    return (
      <div className="rounded-lg border border-line bg-white p-3">
        <AccessoriesEditor value={rows} onChange={setRows} />
        {error && (
          <div className="mt-2">
            <Alert>{error}</Alert>
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <Button type="button" onClick={() => void save()} busy={busy}>
            Save accessories
          </Button>
          <Button type="button" variant="secondary" onClick={() => setRows(null)} disabled={busy}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  return (
    <span>
      {list.length ? accessoriesText(list) : <span className="text-muted">None</span>}
      {canEdit && (
        <button type="button" onClick={() => setRows(draftsOf(list))} className="ml-2 text-sm font-semibold text-info hover:underline">
          {list.length ? "Edit" : "Add"}
        </button>
      )}
    </span>
  );
}
