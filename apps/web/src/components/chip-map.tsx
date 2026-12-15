"use client";

import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { qs, useDebounced } from "@/lib/use-debounced";
import { fmtDateTime } from "@/lib/format";
import type { BoardDesignSummary, ChipMap, ChipPart, ChipState, JobDetail } from "@/lib/types";
import { Alert, Button, Card, Field, FoldCard, Input, Loading, Select, Textarea } from "./ui";
import { BoardHistoryNote, useBoardHistory } from "./board-history";
import { PART_SLOT_LABEL } from "@bmerc/shared";
import { PartLink, type Assembly } from "./assembly";
import { Icon } from "./icons";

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
  // Spare chips and how many are left at this site: replaced chips come out of stock as one of them.
  const chipParts = useApi<ChipPart[]>(editable && j.chipMaps.length ? `/jobs/${j.id}/chip-parts` : null);
  const takenBy = (mapId: string) => j.parts.filter((p) => p.chipMap?.id === mapId).reduce((n, p) => n + p.qty, 0);
  const [shownId, setShownId] = useState<string | null>(null);
  // The board shown: the one picked, else the newest (a map just added is the one to work on).
  const current = j.chipMaps.find((m) => m.id === shownId) ?? j.chipMaps[j.chipMaps.length - 1];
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
          job={j}
          onCancel={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            setShownId(null);
            onSaved();
          }}
        />
      )}
      {j.chipMaps.length === 0 && !adding && <p className="mt-4 text-sm text-muted">No chip maps yet.</p>}
      {/* Several boards: pick one from the list (owner's request 2026-12-16). The others stay mounted, only hidden,
          so marks not yet saved on one board are kept while looking at another. */}
      {j.chipMaps.length > 1 && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <label htmlFor={`chip-map-pick-${j.id}`} className="text-sm font-semibold text-ink">
            Board
          </label>
          <Select id={`chip-map-pick-${j.id}`} value={current?.id ?? ""} onChange={(e) => setShownId(e.target.value)} className="min-w-0 flex-1 sm:max-w-xl">
            {j.chipMaps.map((m) => (
              <option key={m.id} value={m.id}>
                {mapOption(m)}
              </option>
            ))}
          </Select>
          <span className="text-sm text-muted">
            {j.chipMaps.findIndex((m) => m.id === current?.id) + 1} of {j.chipMaps.length}
          </span>
        </div>
      )}
      <div className="mt-2">
        {j.chipMaps.map((m) => (
          <div key={`${m.id}:${m.updatedAt}`} hidden={m.id !== current?.id}>
            <ChipMapEditor jobId={j.id} map={m} editable={editable} onSaved={onSaved} chipParts={chipParts.data} taken={takenBy(m.id)} />
          </div>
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

/** One line per board in the picker, from what was typed at intake: which board, its serial, design and marks. */
function mapOption(m: ChipMap) {
  const n = (s: ChipState) => Object.values(m.chipStatus ?? {}).filter((v) => v === s).length;
  const marks = [n("bad") && `${n("bad")} bad`, n("replaced") && `${n("replaced")} replaced`, n("suspect") && `${n("suspect")} suspect`].filter(Boolean).join(", ");
  return [m.label, m.boardSerialNo ? `SN ${m.boardSerialNo}` : "no serial", m.designName, marks || "no marks"].join(" · ");
}

const HB_SLOTS = ["hb1", "hb2", "hb3"] as const;
type HbSlot = (typeof HB_SLOTS)[number];

/**
 * A new chip map. Which board it is for is never typed twice (owner's request 2026-12-11):
 *  - a whole miner: pick the hashboard from its Parts inside; its serial comes from there. Only a slot whose serial
 *    was not given at intake asks for it, once, and saves it to Parts inside too;
 *  - a single hashboard: the job's own board;
 *  - anything else: type or scan the board's serial.
 */
function AddChipMap({ job: j, onCancel, onCreated }: { job: JobDetail; onCancel: () => void; onCreated: () => void }) {
  const jobId = j.id;
  const miner = j.device.kind === "miner";
  const lone = j.device.kind === "hashboard";
  const assembly = useApi<Assembly>(miner ? `/jobs/${jobId}/assembly` : null);
  const taken = new Set(j.chipMaps.map((m) => m.slot).filter(Boolean));
  const free = HB_SLOTS.filter((s) => !taken.has(s));
  const [slot, setSlot] = useState<HbSlot | "">(free[0] ?? "");
  const inSlot = slot ? assembly.data?.slots.find((s) => s.slot === slot)?.part : undefined;
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const designs = useApi<BoardDesignSummary[]>(`/board-designs${qs({ q })}`);
  const [picked, setPicked] = useState<BoardDesignSummary | null>(null);
  const [label, setLabel] = useState(lone ? "Hashboard" : `Hashboard ${j.chipMaps.length + 1}`);
  const [serial, setSerial] = useState("");
  const known = lone ? j.device.serialNo : (inSlot?.serialNo ?? "");
  const history = useBoardHistory(known || serial, jobId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      const body = miner && slot ? { designId: picked.id, slot, boardSerialNo: inSlot ? null : serial.trim() || null } : { designId: picked.id, label, boardSerialNo: lone ? null : serial.trim() || null };
      await api(`/jobs/${jobId}/chip-maps`, { method: "POST", body });
      onCreated();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-line p-4">
      <div className="grid gap-x-4 sm:grid-cols-2">
        {miner ? (
          <Field label="Which hashboard" hint={free.length ? "From Parts inside: its serial comes from there." : "Every hashboard of this miner has a chip map."}>
            {(id) => (
              <Select id={id} value={slot} onChange={(e) => setSlot(e.target.value as HbSlot | "")}>
                {free.map((s) => {
                  const part = assembly.data?.slots.find((x) => x.slot === s)?.part;
                  return (
                    <option key={s} value={s}>
                      {PART_SLOT_LABEL[s]} · {part ? `SN ${part.serialNo}` : "SN not recorded yet"}
                    </option>
                  );
                })}
              </Select>
            )}
          </Field>
        ) : lone ? (
          <Field label="Board">
            {() => (
              <p className="py-2 text-sm">
                This job&apos;s hashboard · <PartLink serial={j.device.serialNo} />
              </p>
            )}
          </Field>
        ) : (
          <Field label="Label">{(id) => <Input id={id} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />}</Field>
        )}
        {miner && slot && !inSlot && assembly.data && (
          <Field label={`${PART_SLOT_LABEL[slot]} SN`} hint="Not given at intake. Type or scan it once: it is saved to Parts inside too.">
            {(id) => <Input id={id} value={serial} maxLength={120} autoComplete="off" onChange={(e) => setSerial(e.target.value.toUpperCase())} />}
          </Field>
        )}
        {!miner && !lone && (
          <Field label="Board serial number" hint="Type or scan it: the board's repair history follows it from job to job.">
            {(id) => <Input id={id} value={serial} maxLength={120} autoComplete="off" onChange={(e) => setSerial(e.target.value.toUpperCase())} />}
          </Field>
        )}
        <Field label="Find board design">{(id) => <Input id={id} placeholder="Board name, e.g. S19" value={search} onChange={(e) => setSearch(e.target.value)} />}</Field>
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
        <Button onClick={() => void create()} busy={busy} disabled={!picked || (miner ? !slot : !label.trim())}>
          Create chip map
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ChipMapEditor({
  jobId,
  map,
  editable,
  onSaved,
  chipParts,
  taken,
}: {
  jobId: string;
  map: ChipMap;
  editable: boolean;
  onSaved: () => void;
  chipParts?: ChipPart[];
  /** Chips this map has taken from stock so far. */
  taken: number;
}) {
  const [status, setStatus] = useState<Record<string, ChipState>>(map.chipStatus ?? {});
  const [chipPartId, setChipPartId] = useState(map.chipPart?.id ?? "");
  const [note, setNote] = useState(map.note ?? "");
  const [serial, setSerial] = useState(map.boardSerialNo ?? "");
  // No mark is picked at first, so a stray tap never paints a chip the wrong colour.
  const [tool, setTool] = useState<ChipState | "ok" | null>(null);
  const [pickFirst, setPickFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A map on a known board takes its serial from the board's record: it is not typed here.
  const serialFixed = !!map.boardDeviceId;
  const partChanged = chipPartId !== (map.chipPart?.id ?? "");
  const dirty = JSON.stringify(status) !== JSON.stringify(map.chipStatus ?? {}) || note !== (map.note ?? "") || (!serialFixed && serial.trim() !== (map.boardSerialNo ?? "")) || partChanged;
  const { grid, chips, tempSensors } = map.layout;
  const temps = new Map(tempSensors.map((t) => [`${t.col},${t.row}`, t.index]));
  // Earlier repairs of this board (other jobs): their replaced chips are outlined on the map, when drawn on the same
  // board design, so a chip that fails again in a spot already reworked stands out.
  const history = useBoardHistory(map.boardSerialNo, jobId);
  const earlier = new Set((history?.history ?? []).flatMap((r) => r.maps.filter((m) => m.designId === map.taasDesignId).flatMap((m) => m.replaced)));
  const counts = Object.values(status).reduce<Record<string, number>>((acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }), {});

  function tap(num: number) {
    if (!editable) return;
    if (!tool) return setPickFirst(true);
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
      await api(`/jobs/${jobId}/chip-maps/${map.id}`, {
        method: "PUT",
        body: { chipStatus: status, note: note || null, ...(serialFixed ? {} : { boardSerialNo: serial.trim() || null }), ...(partChanged ? { chipPartId: chipPartId || null } : {}) },
      });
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
          <span className={cx("text-xs font-medium", pickFirst ? "text-danger" : "text-muted")}>{tool ? "Tap a chip to mark it:" : "Pick a mark first, then tap chips:"}</span>
          {TOOLS.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={tool === t}
              onClick={() => { setTool(t); setPickFirst(false); }}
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

      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 overflow-x-auto px-1 pb-2 pt-2">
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
        {/* Beside the map (owner's request 2026-12-16): stock, the marked chips, note and Save fill the space on the right.
            The count left drops as chips are marked replaced; stock moves only on Save. */}
        <div className="flex min-w-0 flex-1 flex-col gap-3 lg:mt-2">
          <div className="grid gap-3 xl:grid-cols-2">
            <ChipStock
              map={map}
              editable={editable}
              chipParts={chipParts}
              chipPartId={chipPartId}
              onChipPart={setChipPartId}
              replaced={counts.replaced ?? 0}
              taken={taken}
            />
            <MarkedChips status={status} />
          </div>

          {editable ? (
            <div className="rounded-xl border border-line bg-white p-4 shadow-[0_1px_3px_rgba(16,24,40,.06)]">
              {!serialFixed && (
                <Field label="Board serial number" hint={map.boardSerialNo ? undefined : "Add it so this board's repair history follows it to its next repair."}>
                  {(id) => <Input id={id} value={serial} maxLength={120} autoComplete="off" onChange={(e) => setSerial(e.target.value.toUpperCase())} />}
                </Field>
              )}
              <Field label="Note">{(id) => <Textarea id={id} value={note} maxLength={2000} placeholder="e.g. Reballed chip 12, replaced 40 and 41" onChange={(e) => setNote(e.target.value)} />}</Field>
              {error && <Alert>{error}</Alert>}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void save()} busy={busy} disabled={!dirty}>
                  Save chip map
                </Button>
                {dirty && (
                  <Button variant="secondary" onClick={() => { setStatus(map.chipStatus ?? {}); setNote(map.note ?? ""); setSerial(map.boardSerialNo ?? ""); setChipPartId(map.chipPart?.id ?? ""); }} disabled={busy}>
                    Undo changes
                  </Button>
                )}
                <Button variant="secondary" icon="trash" onClick={() => void remove()} disabled={busy} className="ml-auto">
                  Delete
                </Button>
              </div>
            </div>
          ) : (
            map.note && <p className="text-sm"><span className="text-muted">Note:</span> {map.note}</p>
          )}
        </div>
      </div>
    </section>
  );
}

/** The chips marked on this map, by mark, so the numbers can be read (or copied into a note) at a glance. */
function MarkedChips({ status }: { status: Record<string, ChipState> }) {
  const by = (s: ChipState) => Object.keys(status).filter((k) => status[k] === s).map(Number).sort((x, y) => x - y);
  const any = Object.keys(status).length > 0;
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-[0_1px_3px_rgba(16,24,40,.06)]">
      <div className="flex items-center gap-2.5 border-b border-line bg-soft/60 px-4 py-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy text-white">
          <Icon name="list" size={16} />
        </span>
        <div className="min-w-0">
          <b className="block text-sm text-ink">Marked chips</b>
          <span className="block text-xs text-muted">Chip numbers on this board</span>
        </div>
      </div>
      <div className="space-y-3 p-4">
        {!any && <p className="text-sm text-muted">No chips marked yet. Pick a mark above, then tap chips on the map.</p>}
        {(Object.keys(STATE) as ChipState[]).map((s) => {
          const nums = by(s);
          if (!nums.length) return null;
          return (
            <div key={s}>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted">
                <span className={cx("h-2.5 w-2.5 rounded-sm", STATE[s].dot)} />
                {STATE[s].label} · {nums.length}
              </div>
              <div className="flex flex-wrap gap-1">
                {nums.map((n) => (
                  <span key={n} className={cx("min-w-7 rounded-md px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums", STATE[s].cell)}>
                    {n}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Where replaced chips come from (owner's request 2026-12-11): saving the map takes as many of the chosen spare chip
 * from this site's stock as chips marked replaced, and puts back any that are cleared. No part request.
 */
function ChipStock({
  map,
  editable,
  chipParts,
  chipPartId,
  onChipPart,
  replaced,
  taken,
}: {
  map: ChipMap;
  editable: boolean;
  chipParts?: ChipPart[];
  chipPartId: string;
  onChipPart: (id: string) => void;
  replaced: number;
  taken: number;
}) {
  if (!editable) {
    return (
      <p className="text-sm text-muted">
        {map.chipPart ? (
          <>
            Chips from stock: <b className="text-ink">{map.chipPart.name}</b> × {taken}
          </>
        ) : (
          "Replaced chips are not taken from stock for this map."
        )}
      </p>
    );
  }
  const options = [...(chipParts ?? [])];
  if (map.chipPart && !options.some((p) => p.id === map.chipPart!.id)) options.unshift({ ...map.chipPart, left: 0, fits: false });
  const chosen = options.find((p) => p.id === chipPartId);
  const samePart = chipPartId === (map.chipPart?.id ?? "");
  // What saving does to stock: the same chip moves by the difference; another chip returns all and takes all.
  const take = chipPartId ? (samePart ? replaced - taken : replaced) : 0;
  const back = samePart ? 0 : taken;
  const short = chosen && take > chosen.left;
  let effect: string;
  if (!chipPartId) effect = back ? `Saving returns ${back} ${map.chipPart?.name ?? "chips"} to stock.` : "Replaced chips are not taken from stock.";
  else if (take > 0) effect = `Saving takes ${take} more from stock${back ? ` and returns ${back} ${map.chipPart?.name}` : ""}.`;
  else if (take < 0) effect = `Saving returns ${-take} to stock.`;
  else effect = back ? `Saving returns ${back} ${map.chipPart?.name} to stock.` : "";

  const after = chosen ? chosen.left - take : null;
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-[0_1px_3px_rgba(16,24,40,.06)]">
      <div className="flex items-center gap-2.5 border-b border-line bg-soft/60 px-4 py-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy text-white">
          <Icon name="cpu" size={16} />
        </span>
        <div className="min-w-0">
          <b className="block text-sm text-ink">Chips from stock</b>
          <span className="block text-xs text-muted">Replaced chips are taken as this part</span>
        </div>
      </div>
      <div className="p-4">
        <Select id={`chip-part-${map.id}`} aria-label="Replaced chips come out of stock as" value={chipPartId} onChange={(e) => onChipPart(e.target.value)} className="w-full">
          <option value="">Not taken from stock</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.left} left here{p.fits ? " · fits this model" : ""}
            </option>
          ))}
        </Select>

        {chosen && after !== null && (
          <div className="mt-4 flex items-stretch gap-2">
            <div className="flex-1 rounded-lg bg-soft px-3 py-2.5 text-center">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">In stock</div>
              <div className="mt-0.5 text-3xl font-bold leading-none tabular-nums text-ink">{chosen.left}</div>
            </div>
            <div className="flex flex-col items-center justify-center">
              <span aria-hidden className="text-lg text-muted">→</span>
              {take !== 0 && (
                <span className={cx("mt-0.5 rounded-full px-1.5 text-[11px] font-bold tabular-nums", short ? "bg-danger text-white" : take > 0 ? "bg-warn/15 text-warn" : "bg-success/15 text-success")}>
                  {take > 0 ? `−${take}` : `+${-take}`}
                </span>
              )}
            </div>
            <div className={cx("flex-1 rounded-lg px-3 py-2.5 text-center ring-1", short ? "bg-danger/10 ring-danger/40" : take ? "bg-primary/5 ring-primary/30" : "bg-soft ring-transparent")}>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">After save</div>
              <div className={cx("mt-0.5 text-3xl font-bold leading-none tabular-nums", short ? "text-danger" : take ? "text-primary" : "text-ink")}>{after}</div>
            </div>
          </div>
        )}

        <div className="mt-3 flex items-center justify-between rounded-lg border border-dashed border-line px-3 py-2 text-sm">
          <span className="text-muted">Used on this board</span>
          <b className="tabular-nums text-ink">{taken}</b>
        </div>

        {short ? (
          <p className="mt-2 text-xs font-semibold text-danger">Not enough in stock: only {chosen.left} left here. Saving will be refused.</p>
        ) : effect ? (
          <p className="mt-2 text-xs text-muted">{effect} Stock changes only when you press Save chip map.</p>
        ) : null}
        {!chipPartId && chipParts && chipParts.length === 0 && (
          <p className="mt-2 text-xs text-muted">
            No spare chip is in Parts yet{map.layout.asicModel ? ` for ${map.layout.asicModel}` : ""}. Add one under Parts (category Chips) to take chips from stock.
          </p>
        )}
      </div>
    </div>
  );
}
