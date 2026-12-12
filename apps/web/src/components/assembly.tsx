"use client";

import { PART_SLOTS, PART_SLOT_LABEL, type PartSlot } from "@bmerc/shared";
import Link from "next/link";
import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/format";
import { Alert, Button, Field, FoldCard, Input } from "./ui";
import { boardHistoryHref } from "./board-history";

// Parts inside a whole miner (owner's feedback 2026-12-09, items 3 and 4): the serial of each hashboard, the
// control board and the PSU. Typed at intake (optional) or on the job by whoever works on it.

export type PartSerials = Record<PartSlot, string>;
export const emptyParts = (): PartSerials => ({ hb1: "", hb2: "", hb3: "", ctrl: "", psu: "" });

/** Only the slots typed in, for intake: an empty field there means "not typed", not "empty slot". */
export function typedParts(p: PartSerials) {
  const out: Partial<Record<PartSlot, string>> = {};
  for (const s of PART_SLOTS) if (p[s].trim()) out[s] = p[s].trim();
  return Object.keys(out).length ? out : undefined;
}

/** Five serial fields, each linking to that part's repair history once typed. */
export function PartSerialFields({ value, onChange, errors = {} }: { value: PartSerials; onChange: (v: PartSerials) => void; errors?: Partial<Record<PartSlot, string>> }) {
  return (
    <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
      {PART_SLOTS.map((s) => (
        <Field key={s} label={`${PART_SLOT_LABEL[s]} SN`} error={errors[s]}>
          {(id) => (
            <Input
              id={id}
              autoComplete="off"
              spellCheck={false}
              placeholder="Scan or type"
              maxLength={120}
              value={value[s]}
              onChange={(e) => onChange({ ...value, [s]: e.target.value.toUpperCase() })}
            />
          )}
        </Field>
      ))}
    </div>
  );
}

/** A serial that opens the part's history page. */
export function PartLink({ serial }: { serial: string }) {
  return (
    <Link href={boardHistoryHref(serial)} className="font-mono text-info hover:underline">
      {serial}
    </Link>
  );
}

export interface Assembly {
  slots: Array<{ slot: PartSlot; label: string; part: { id: string; serialNo: string; model: string; fittedAt: string } | null }>;
  canEdit: boolean;
}

const serialsOf = (a: Assembly): PartSerials => {
  const p = emptyParts();
  for (const s of a.slots) if (s.part) p[s.slot] = s.part.serialNo;
  return p;
};

/**
 * The job page of a whole miner: what is inside it, with each part's history one click away. Whoever works on the
 * job types the serials; changing one records the old part coming out and the new one going in.
 */
export function AssemblyCard({ jobId, startOpen }: { jobId: string; startOpen?: boolean }) {
  const a = useApi<Assembly>(`/jobs/${jobId}/assembly`);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<PartSerials>(emptyParts);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[] | null>(null);
  if (!a.data || !a.data.slots.length) return null;
  const known = a.data.slots.filter((s) => s.part).length;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = Object.fromEntries(PART_SLOTS.map((s) => [s, draft[s].trim() || null]));
      const r = await api<{ changes: string[] }>(`/jobs/${jobId}/assembly`, { method: "PUT", body });
      setSaved(r.changes);
      setEditing(false);
      a.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FoldCard title="Parts inside" summary={known ? `${known} of ${PART_SLOTS.length} serials recorded` : "No serials recorded yet"} startOpen={startOpen} className="mb-4">
      {editing ? (
        <>
          <p className="mb-2 text-[13px] text-muted">Changing a serial records the old part coming out and the new one going in. Clear a field when the part is not in the machine.</p>
          <PartSerialFields value={draft} onChange={setDraft} />
          {error && (
            <div className="mb-2">
              <Alert>{error}</Alert>
            </div>
          )}
          <div className="flex flex-wrap gap-2.5">
            <Button busy={busy} onClick={() => void save()}>
              Save
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => (setEditing(false), setError(null))}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          {saved && saved.length > 0 && <div className="mb-3 rounded-lg bg-[#d1fae5] px-3 py-2 text-sm text-success">Saved: {saved.join("; ")}</div>}
          <ul className="divide-y divide-soft text-sm">
            {a.data.slots.map((s) => (
              <li key={s.slot} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                <span className="text-muted">{s.label}</span>
                {s.part ? (
                  <span>
                    <PartLink serial={s.part.serialNo} /> <span className="text-xs text-muted">since {fmtDate(s.part.fittedAt)}</span>
                  </span>
                ) : (
                  <span className="text-neutral">Not recorded</span>
                )}
              </li>
            ))}
          </ul>
          {a.data.canEdit && (
            <div className="mt-3">
              <Button variant="secondary" onClick={() => (setDraft(serialsOf(a.data!)), setSaved(null), setEditing(true))}>
                {known ? "Edit serials" : "Add serials"}
              </Button>
            </div>
          )}
        </>
      )}
    </FoldCard>
  );
}

/**
 * The serial already known for a board of this job, so the technician does not type it again (owner's feedback
 * 2026-12-10): for a whole miner, what was typed under "Parts inside"; for a board sent in alone, its own serial.
 */
export function useKnownSerial(job: { id: string; device: { kind: string; serialNo: string } }) {
  const miner = job.device.kind === "miner";
  const a = useApi<Assembly>(miner ? `/jobs/${job.id}/assembly` : null);
  return (component: string): string => {
    if (!miner) return job.device.kind === "hashboard" && component.toLowerCase().startsWith("hashboard") ? job.device.serialNo : "";
    const name = component.trim().toLowerCase() === "power supply" ? "psu" : component.trim().toLowerCase();
    const hit = a.data?.slots.find((s) => s.label.toLowerCase() === name || PART_SLOT_LABEL[s.slot].toLowerCase() === name);
    return hit?.part?.serialNo ?? "";
  };
}
