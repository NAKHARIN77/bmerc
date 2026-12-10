"use client";

import { CARRIERS, CARRIER_LABEL, type Carrier } from "@bmerc/shared";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { Shipment } from "@/lib/types";

// How finished items go back to the customer (owner's feedback 2026-12-09, items 1 and 5): the form the shop fills
// when it sends items back, and the one line that shows a shipment everywhere else.

export interface ShipmentDraft {
  carrier: Carrier | "";
  trackingNo: string;
  boxes: string;
  note: string;
}

export const emptyShipment = (): ShipmentDraft => ({ carrier: "", trackingNo: "", boxes: "", note: "" });

export const draftOf = (s: Shipment): ShipmentDraft => ({
  carrier: s.carrier ?? "",
  trackingNo: s.trackingNo ?? "",
  boxes: s.boxes ? String(s.boxes) : "",
  note: s.note ?? "",
});

/** The request body. Empty fields are sent as null, so clearing a field clears it. */
export function shipmentBody(d: ShipmentDraft) {
  const pickup = d.carrier === "pickup";
  const boxes = Number.parseInt(d.boxes, 10);
  return {
    carrier: d.carrier || null,
    trackingNo: pickup ? null : d.trackingNo.trim() || null,
    boxes: pickup || !Number.isFinite(boxes) ? null : boxes,
    note: d.note.trim() || null,
  };
}

/** Carrier, tracking number, boxes and a note. The tracking number can wait until the courier gives it. */
export function ShipmentForm({ value: d, onChange }: { value: ShipmentDraft; onChange: (d: ShipmentDraft) => void }) {
  const set = (patch: Partial<ShipmentDraft>) => onChange({ ...d, ...patch });
  const pickup = d.carrier === "pickup";
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_0.6fr]">
      <Field label="Sent by">
        {(id) => (
          <Select id={id} value={d.carrier} onChange={(e) => set({ carrier: e.target.value as Carrier | "" })}>
            <option value="">Choose…</option>
            {CARRIERS.map((c) => (
              <option key={c} value={c}>
                {CARRIER_LABEL[c]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {!pickup && (
        <Field label="Tracking number" hint="Can be added later">
          {(id) => <Input id={id} value={d.trackingNo} maxLength={60} autoComplete="off" spellCheck={false} placeholder="e.g. 1234567890" onChange={(e) => set({ trackingNo: e.target.value })} />}
        </Field>
      )}
      {!pickup && (
        <Field label="Boxes">
          {(id) => <Input id={id} type="number" inputMode="numeric" min={1} max={999} value={d.boxes} onChange={(e) => set({ boxes: e.target.value })} />}
        </Field>
      )}
      <div className="sm:col-span-3">
        <Field label="Note (optional)">
          {(id) => <Textarea id={id} rows={2} maxLength={500} value={d.note} placeholder={pickup ? "e.g. Picked up by Mr. Somchai" : "e.g. Insured, signature required"} onChange={(e) => set({ note: e.target.value })} />}
        </Field>
      </div>
    </div>
  );
}

/** "DHL 1234567890" with a link to the carrier's tracking page, or what is still missing. */
export function ShipmentVia({ s, className }: { s: Pick<Shipment, "carrier" | "trackingNo" | "trackUrl">; className?: string }) {
  if (!s.carrier) return <span className={`text-muted ${className ?? ""}`}>Courier not recorded</span>;
  if (s.carrier === "pickup") return <span className={className}>{CARRIER_LABEL.pickup}</span>;
  return (
    <span className={className}>
      {CARRIER_LABEL[s.carrier]}{" "}
      {s.trackingNo ? (
        s.trackUrl ? (
          <a href={s.trackUrl} target="_blank" rel="noopener noreferrer" className="font-mono font-semibold text-info hover:underline">
            {s.trackingNo} ↗
          </a>
        ) : (
          <span className="font-mono">{s.trackingNo}</span>
        )
      ) : (
        <span className="text-warn">· no tracking number yet</span>
      )}
    </span>
  );
}
