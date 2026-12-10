"use client";

import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { qs, useDebounced } from "@/lib/use-debounced";
import { fmtDateTime } from "@/lib/format";
import type { BoardDesignSummary, ChipMap, ChipState, JobDetail } from "@/lib/types";
import { Alert, Button, Card, Field, FoldCard, Input, Loading, Textarea } from "./ui";
import { BoardHistoryNote, useBoardHistory } from "./board-history";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

// Colors and labels for each chip state. A chip with no state is OK.
const STATE: Record<ChipState, { label: string; cell: string; dot: string }> = {
  bad: { label: "Bad", cell: "bg-danger text-white", dot: "bg-danger" },
  replaced: { label: "Replaced", cell: "bg-success text-white", dot: "bg-success" },
  suspect: { label: "Suspect", cell: "bg-warn text-white", dot: "bg-warn" },
};
const TOOLS: Array<ChipState | "ok"> = ["bad", "replaced", "suspect", "ok"];

/**
 * Chip maps of the hashboards worked on in this job. The board layouts come from the TAAS board design catalog;
 * the technician picks one per hashboard and taps chips to mark them bad, replaced or suspect.
 */
export function ChipMapsCard({ job: j, onSaved, fold, startOpen }: { job: JobDetail; onSaved: () => void; fold?: boolean; startOpen?: boolean }) {
  const [adding, setAdding] = useState(false);
  const editable = j.can.work;
  const hint = "Mark the ASIC chips on each hashboard. Board layouts come from the TAAS board catalog.";
  const add = editable && !adding && (
    <Button icon="plus" onClick={() => setAdding(true)}>
      Add chip map
    </Button>
  );
  const body = (
    <>
      {adding && (
        <AddChipMap
          jobId={j.id}
          defaultLabel={`Hashboard ${j.chipMaps.length + 1}`}
          onCancel={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            onSaved();
          }}
        />
      )}
      {j.chipMaps.length === 0 && !adding && <p className="mt-4 text-sm text-muted">No chip maps yet.</p>}
      <div className="mt-2 space-y-6">
        {j.chipMaps.map((m) => (
          <ChipMapEditor key={`${m.id}:${m.updatedAt}`} jobId={j.id} map={m} editable={editable} onSaved={onSaved} />
        ))}
      </div>
    </>
  );

  // On the job page the card opens short: closed until the job has a chip map, unless `startOpen`.
  if (fold) {
    return (
      <FoldCard
        className="mt-4"
        title="Chip maps"
        summary={j.chipMaps.length ? `${j.chipMaps.length} ${j.chipMaps.length === 1 ? "hashboard" : "hashboards"}` : "None yet"}
        startOpen={!!startOpen || j.chipMaps.length > 0}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{hint}</p>
          {add}
        </div>
        {body}
      </FoldCard>
    );
  }
  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <b className="text-base">Chip maps</b>
          <p className="mt-1 text-sm text-muted">{hint}</p>
        </div>
        {add}
      </div>
      {body}
    </Card>
  );
}

function AddChipMap({ jobId, defaultLabel, onCancel, onCreated }: { jobId: string; defaultLabel: string; onCancel: () => void; onCreated: () => void }) {
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const designs = useApi<BoardDesignSummary[]>(`/board-designs${qs({ q })}`);
  const [picked, setPicked] = useState<BoardDesignSummary | null>(null);
  const [label, setLabel] = useState(defaultLabel);
  const [serial, setSerial] = useState("");
  const history = useBoardHistory(serial, jobId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/jobs/${jobId}/chip-maps`, { method: "POST", body: { designId: picked.id, label, boardSerialNo: serial || null } });
      onCreated();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-line p-4">
      <div className="grid gap-x-4 sm:grid-cols-3">
        <Field label="Find board">{(id) => <Input id={id} placeholder="Board name, e.g. S19" value={search} onChange={(e) => setSearch(e.target.value)} />}</Field>
        <Field label="Label">{(id) => <Input id={id} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />}</Field>
        <Field label="Board serial number" hint="Type or scan it: the board's repair history follows it from job to job.">
          {(id) => <Input id={id} value={serial} maxLength={120} autoComplete="off" onChange={(e) => setSerial(e.target.value)} />}
        </Field>
      </div>
      <BoardHistoryNote h={history} before />
      {designs.error && <Alert>{errorMessage(designs.error)}</Alert>}
      {!designs.data && !designs.error && <Loading label="Loading boards from TAAS…" />}
      {designs.data && (
        <div className="max-h-64 overflow-y-auto rounded-lg bg-field p-1">
          {designs.data.length === 0 && <p className="p-3 text-sm text-muted">No board matches.</p>}
          {designs.data.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setPicked(d)}
              className={cx("flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm", picked?.id === d.id ? "bg-primary text-white" : "hover:bg-white")}
            >
              <span className="font-semibold">{d.name}</span>
              <span className={picked?.id === d.id ? "text-white/80" : "text-muted"}>
                {[d.manufacturer, d.asicModel, `${d.chipCount} chips`].filter(Boolean).join(" · ")}
              </span>
            </button>
          ))}
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <Button onClick={() => void create()} busy={busy} disabled={!picked || !label.trim()}>
          Create chip map
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ChipMapEditor({ jobId, map, editable, onSaved }: { jobId: string; map: ChipMap; editable: boolean; onSaved: () => void }) {
  const [status, setStatus] = useState<Record<string, ChipState>>(map.chipStatus ?? {});
  const [note, setNote] = useState(map.note ?? "");
  const [serial, setSerial] = useState(map.boardSerialNo ?? "");
  const [tool, setTool] = useState<ChipState | "ok">("bad");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(status) !== JSON.stringify(map.chipStatus ?? {}) || note !== (map.note ?? "") || serial.trim() !== (map.boardSerialNo ?? "");
  const { grid, chips, tempSensors } = map.layout;
  const temps = new Map(tempSensors.map((t) => [`${t.col},${t.row}`, t.index]));
  // Earlier repairs of this board (other jobs): their replaced chips are outlined on the map, when drawn on the same
  // board design, so a chip that fails again in a spot already reworked stands out.
  const history = useBoardHistory(map.boardSerialNo, jobId);
  const earlier = new Set((history?.history ?? []).flatMap((r) => r.maps.filter((m) => m.designId === map.taasDesignId).flatMap((m) => m.replaced)));
  const counts = Object.values(status).reduce<Record<string, number>>((acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }), {});

  function tap(num: number) {
    if (!editable) return;
    setStatus((prev) => {
      const next = { ...prev };
      if (tool === "ok" || prev[num] === tool) delete next[num];
      else next[num] = tool;
      return next;
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/jobs/${jobId}/chip-maps/${map.id}`, { method: "PUT", body: { chipStatus: status, note: note || null, boardSerialNo: serial.trim() || null } });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete the chip map "${map.label}"?`)) return;
    setBusy(true);
    try {
      await api(`/jobs/${jobId}/chip-maps/${map.id}`, { method: "DELETE" });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <section className="border-t border-line pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <b>{map.label}</b>
          <p className="text-sm text-muted">
            {map.designName}
            {map.layout.asicModel ? ` · ${map.layout.asicModel}` : ""} · {chips.length} chips
            {map.boardSerialNo ? ` · SN ${map.boardSerialNo}` : ""} · updated {fmtDateTime(map.updatedAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          {(Object.keys(STATE) as ChipState[]).map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5">
              <span className={cx("h-3 w-3 rounded-sm", STATE[s].dot)} />
              {STATE[s].label} <b>{counts[s] ?? 0}</b>
            </span>
          ))}
        </div>
      </div>

      <BoardHistoryNote h={history} before className="mt-3" />
      {earlier.size > 0 && (
        <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted">
          <span className="h-3 w-3 rounded-sm border-2 border-dashed border-navy" aria-hidden /> Replaced in an earlier repair: <b className="text-ink">{earlier.size}</b>
        </p>
      )}

      {editable && (
        <div className="mt-3 flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Mark chips as">
          <span className="text-xs font-medium text-muted">Tap a chip to mark it:</span>
          {TOOLS.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={tool === t}
              onClick={() => setTool(t)}
              className={cx(
                "inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold",
                tool === t ? "bg-primary text-white" : "bg-soft text-ink hover:bg-line",
              )}
            >
              <span className={cx("h-2.5 w-2.5 rounded-sm", t === "ok" ? "bg-white ring-1 ring-neutral" : STATE[t].dot)} />
              {t === "ok" ? "OK (clear)" : STATE[t].label}
            </button>
          ))}
        </div>
      )}

      <div className="mt-3 overflow-x-auto px-1 pb-2 pt-2">
        <div className="grid w-max gap-1" style={{ gridTemplateColumns: `repeat(${grid.cols}, 2.25rem)`, gridTemplateRows: `repeat(${grid.rows}, 2.25rem)` }}>
          {chips.map((c) => {
            const s = status[c.num];
            const t = temps.get(`${c.col},${c.row}`);
            return (
              <button
                key={c.num}
                type="button"
                title={`Chip ${c.num}${s ? ` · ${STATE[s].label}` : ""}${earlier.has(c.num) ? " · replaced in an earlier repair" : ""}${t ? ` · T${t}` : ""}`}
                onClick={() => tap(c.num)}
                disabled={!editable}
                style={{ gridColumn: c.col + 1, gridRow: c.row + 1 }}
                className={cx(
                  "relative rounded-md text-[11px] font-semibold tabular-nums transition-colors",
                  s ? STATE[s].cell : "bg-soft text-ink",
                  editable && !s && "hover:bg-line",
                  t !== undefined && "ring-2 ring-info ring-offset-1",
                  earlier.has(c.num) && "outline-2 outline-offset-1 outline-dashed outline-navy",
                )}
              >
                {c.num}
                {t !== undefined && <span className="absolute -right-1 -top-1.5 rounded bg-info px-0.5 text-[8px] leading-tight text-white">T{t}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {editable ? (
        <>
          <div className="mt-2 max-w-xl">
            <Field label="Board serial number" hint={map.boardSerialNo ? undefined : "Add it so this board's repair history follows it to its next repair."}>
              {(id) => <Input id={id} value={serial} maxLength={120} autoComplete="off" onChange={(e) => setSerial(e.target.value)} />}
            </Field>
            <Field label="Note">{(id) => <Textarea id={id} value={note} maxLength={2000} placeholder="e.g. Reballed chip 12, replaced 40 and 41" onChange={(e) => setNote(e.target.value)} />}</Field>
          </div>
          {error && <Alert>{error}</Alert>}
          <div className="mt-2 flex gap-2">
            <Button onClick={() => void save()} busy={busy} disabled={!dirty}>
              Save chip map
            </Button>
            {dirty && (
              <Button variant="secondary" onClick={() => { setStatus(map.chipStatus ?? {}); setNote(map.note ?? ""); setSerial(map.boardSerialNo ?? ""); }} disabled={busy}>
                Undo changes
              </Button>
            )}
            <Button variant="secondary" icon="trash" onClick={() => void remove()} disabled={busy} className="ml-auto">
              Delete
            </Button>
          </div>
        </>
      ) : (
        map.note && <p className="mt-2 text-sm"><span className="text-muted">Note:</span> {map.note}</p>
      )}
    </section>
  );
}
