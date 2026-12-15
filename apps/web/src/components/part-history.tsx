"use client";

import { DEVICE_KIND_LABEL, PART_SLOT_LABEL, WORK_TYPE_LABEL } from "@bmerc/shared";
import Link from "next/link";
import { useState } from "react";
import { fmtDate, fmtDateTime } from "@/lib/format";
import type { DeviceKind } from "@bmerc/shared";
import { useApi } from "@/lib/use-api";
import { qs } from "@/lib/use-debounced";
import type { ChipState, DeviceHistory, PartHistory, PartRepair, PartRole, TestItem, TestValue } from "@/lib/types";
import { HistoryList } from "@/app/(app)/jobs/[id]/job-overview";
import { StatusChip } from "./chips";
import { PhotoGallery } from "./job-photos";
import { Alert, Card, Chip, FoldCard, Kpi, KpiRow } from "./ui";
import { boardHistoryHref } from "./board-history";

// Repair history of anything with a serial, in full (owner's request 2026-12-11): every repair of a miner, a
// hashboard, a control board or a PSU, whether it came in on its own or inside a miner, with the dates, who worked on
// it, what was found and done, chip maps, bench tests, parts, photos and the job's timeline.

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export const ROLE: Record<PartRole, { label: string; tone: "info" | "success" | "warn" | "neutral" }> = {
  sent_in: { label: "Sent in for repair", tone: "info" },
  worked_on: { label: "Repaired inside the miner", tone: "info" },
  fitted: { label: "Fitted as a replacement", tone: "success" },
  taken_out: { label: "Taken out of the miner", tone: "warn" },
  present: { label: "Inside the miner, nothing recorded on it", tone: "neutral" },
};
const RESULT = { repaired: "Repaired", replaced: "Replaced", unchanged: "Not changed" } as const;
const TEST_LABEL: Record<TestItem, string> = { hb1: "Hashboard 1", hb2: "Hashboard 2", hb3: "Hashboard 3", ctrl: "Control board", psu: "PSU", fan: "Fans" };
const TEST_VALUE: Record<TestValue, { label: string; cls: string }> = {
  pass: { label: "Pass", cls: "text-success" },
  fail: { label: "Fail", cls: "text-danger" },
  not_tested: { label: "Not tested", cls: "text-muted" },
  absent: { label: "Not in this device", cls: "text-muted" },
};
const CHIP: Record<ChipState, string> = { bad: "bg-danger text-white", replaced: "bg-success text-white", suspect: "bg-warn text-white" };

/** The numbers at a glance, and a warning when the part reached the company's limits. */
export function PartHistorySummary({ h, what = "this part" }: { h: PartHistory; what?: string }) {
  return (
    <>
      {h.warn && (
        <div className="mb-4">
          <Alert tone="warn">
            {h.repairs} repairs and {h.chipsReplaced} chips replaced on {what}. Your limits are {h.limits.repairs} repairs or {h.limits.chips} chips: check it
            carefully before taking it in again.
          </Alert>
        </div>
      )}
      <KpiRow>
        <Kpi
          label="Repairs here"
          value={h.repairs}
          caption={h.lastAt ? `Last ${fmtDate(h.lastAt)}${h.daysSinceLast !== null ? ` · ${h.daysSinceLast} days ago` : ""}` : "None on record"}
          tone={h.warn ? "warn" : "navy"}
          icon="wrench"
        />
        <Kpi label="Chips replaced" value={h.chipsReplaced} caption={`${h.positions} chip positions`} tone={h.warn ? "warn" : "info"} icon="box" />
        <Kpi label="Jobs on record" value={h.history.length} caption="Including jobs it was only inside the miner" />
      </KpiRow>
    </>
  );
}

/**
 * Every repair, newest first, each in full and open (owner's request 2026-12-11). Jobs where the part was only inside
 * the miner fold away by default.
 */
export function RepairHistoryList({ history, empty = "No repair on record yet." }: { history: PartRepair[]; empty?: string }) {
  const [quiet, setQuiet] = useState(false);
  const hidden = history.filter((r) => !r.counts).length;
  const shown = quiet ? history : history.filter((r) => r.counts);
  if (!history.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <div className="flex flex-col gap-4">
      {shown.map((r) => (
        <RepairCard key={r.jobId} r={r} n={r.counts ? history.filter((x) => x.counts).length - history.filter((x) => x.counts).indexOf(r) : null} open />
      ))}
      {!shown.length && <p className="text-sm text-muted">No repair of this part itself on record.</p>}
      {hidden > 0 && (
        <button type="button" onClick={() => setQuiet((v) => !v)} className="self-start text-sm font-semibold text-info hover:underline">
          {quiet ? "Hide jobs where it was only inside the miner" : `Show ${hidden} more ${hidden === 1 ? "job" : "jobs"} where it was only inside the miner`}
        </button>
      )}
    </div>
  );
}

/** One repair. `n`: its number in the part's repairs (1 = the first). */
export function RepairCard({ r, n, open: startOpen = false }: { r: PartRepair; n: number | null; open?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const insideMiner = r.device.kind === "miner" && r.role !== "sent_in";
  const testsFor = (results: PartRepair["tests"][number]["results"]) =>
    (Object.entries(results ?? {}) as Array<[TestItem, TestValue]>).filter(([k, v]) => v !== "absent" && (!r.slot || !insideMiner || k === r.slot));
  return (
    <Card>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-start justify-between gap-3 text-left" aria-expanded={open}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {n !== null && <span className="rounded-md bg-navy px-2 py-0.5 text-xs font-bold text-white">Repair {n}</span>}
            <b className="text-base">{fmtDate(r.receivedAt)}</b>
            <span className="font-mono text-sm text-muted">{r.number}</span>
            <Chip tone={ROLE[r.role].tone}>{ROLE[r.role].label}</Chip>
          </div>
          <div className="mt-1 text-sm text-muted">
            {insideMiner ? (
              <>
                Inside {r.device.model}{" "}
                <Link href={boardHistoryHref(r.device.serialNo)} onClick={(e) => e.stopPropagation()} className="font-mono text-info hover:underline">
                  {r.device.serialNo}
                </Link>
                {r.slot ? ` · ${PART_SLOT_LABEL[r.slot]}` : ""}
              </>
            ) : (
              <>
                {DEVICE_KIND_LABEL[r.device.kind]} {r.device.model} · came in on its own
              </>
            )}
            {` · ${r.site}`}
            {r.technician ? ` · ${r.technician}` : ""}
            {r.chipsReplaced > 0 ? ` · ${r.chipsReplaced} chips replaced` : ""}
          </div>
        </div>
        <span className="flex items-center gap-2">
          <StatusChip status={r.status} />
          <span className="text-sm text-info">{open ? "Hide" : "Details"}</span>
        </span>
      </button>

      {open && (
        <div className="mt-4 space-y-5 border-t border-soft pt-4 text-sm">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
            <Fact label="Received">{fmtDateTime(r.receivedAt)}</Fact>
            <Fact label="Repair started">{fmtDateTime(r.startedAt)}</Fact>
            <Fact label="QC passed">{fmtDateTime(r.qcPassedAt)}</Fact>
            <Fact label="Sent back">{fmtDateTime(r.dispatchedAt)}</Fact>
            <Fact label="Order">{r.order}</Fact>
            <Fact label="Site">{r.site}</Fact>
            <Fact label="Technician">{r.technician ?? "—"}</Fact>
            <Fact label="Charged as">{r.workType ? WORK_TYPE_LABEL[r.workType] : "—"}</Fact>
          </dl>

          <div className="space-y-1.5">
            <p>
              <span className="text-muted">Reported fault: </span>
              <b>{r.reportedFault ?? "Not given"}</b>
            </p>
            {r.workNote && (
              <p className="whitespace-pre-line">
                <span className="text-muted">Work note: </span>
                {r.workNote}
              </p>
            )}
            {r.rejectReason && <p className="text-danger">Could not be repaired: {r.rejectReason}</p>}
          </div>

          {r.components.length > 0 && (
            <Section title={insideMiner ? "Board record in this job" : "Boards and components"}>
              <ul className="divide-y divide-soft">
                {r.components.map((c) => (
                  <li key={c.id} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                    <span>
                      <b>{c.component}</b>
                      {c.serialNo && <span className="font-mono text-muted"> {c.serialNo}</span>}
                      {c.replacementSerialNo && <span className="font-mono text-muted"> → {c.replacementSerialNo}</span>}
                    </span>
                    <span>
                      {RESULT[c.result]}
                      {c.workDone ? <span className="text-muted"> · {c.workDone}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {r.maps.length > 0 && (
            <Section title="Chip maps">
              <div className="space-y-4">
                {r.maps.map((m) => (
                  <div key={m.id}>
                    <p>
                      <b>{m.label}</b>
                      <span className="text-muted">
                        {" "}
                        · {m.designName}
                        {m.boardSerialNo ? ` · SN ${m.boardSerialNo}` : ""}
                      </span>
                    </p>
                    <p className="mt-0.5">
                      <span className="text-success">Replaced {m.replaced.length}</span>
                      {m.replaced.length > 0 && <span className="text-muted"> (chip {m.replaced.join(", ")})</span>}
                      {" · "}
                      <span className="text-danger">Bad {m.bad.length}</span>
                      {m.bad.length > 0 && <span className="text-muted"> (chip {m.bad.join(", ")})</span>}
                      {" · "}
                      <span className="text-warn">Suspect {m.suspect.length}</span>
                      {m.suspect.length > 0 && <span className="text-muted"> (chip {m.suspect.join(", ")})</span>}
                    </p>
                    {m.note && <p className="mt-0.5 whitespace-pre-line text-muted">Note: {m.note}</p>}
                    <MiniMap layout={m.layout} status={m.chipStatus} />
                  </div>
                ))}
              </div>
            </Section>
          )}

          {r.tests.length > 0 && (
            <Section title="Bench tests">
              <ul className="divide-y divide-soft">
                {r.tests.map((t) => (
                  <li key={t.id} className="py-1.5">
                    <div className="flex flex-wrap justify-between gap-x-4">
                      <span>
                        {fmtDate(t.testedOn)}
                        {t.testedBy ? <span className="text-muted"> · {t.testedBy}</span> : null}
                      </span>
                      <b className={t.passed ? "text-success" : "text-danger"}>{t.passed ? "Passed" : "Failed"}</b>
                    </div>
                    <div className="text-[13px]">
                      {testsFor(t.results).map(([k, v]) => (
                        <span key={k} className="mr-3">
                          {TEST_LABEL[k]}: <span className={TEST_VALUE[v]?.cls}>{TEST_VALUE[v]?.label ?? v}</span>
                        </span>
                      ))}
                    </div>
                    {t.workDone && <div className="text-[13px] text-muted">{t.workDone}</div>}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {r.parts.length > 0 && (
            <Section title={r.partsForWholeMiner ? "Parts used on the miner" : "Parts used"}>
              <ul>
                {r.parts.map((p) => (
                  <li key={p.id}>
                    {p.qty} × {p.part.name} <span className="text-muted">({p.part.sku})</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {r.photos.length > 0 && (
            <Section title="Photos">
              <PhotoGallery photos={r.photos} />
            </Section>
          )}

          <Section title="Job timeline">
            <HistoryList events={r.events.map((e) => ({ ...e, actorId: null }))} />
          </Section>

          {r.canOpen && (
            <Link href={`/jobs/${r.jobId}`} className="inline-block font-semibold text-info hover:underline">
              Open job {r.number}
            </Link>
          )}
        </div>
      )}
    </Card>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </div>
  );
}

/** A small read-only chip map: where the chips were replaced, bad or suspect in that repair. */
function MiniMap({ layout, status }: { layout: PartRepair["maps"][number]["layout"]; status: Record<string, ChipState> }) {
  if (!layout?.chips?.length || !Object.keys(status ?? {}).length) return null;
  return (
    <div className="mt-2 overflow-x-auto pb-1">
      <div className="grid w-max gap-0.5" style={{ gridTemplateColumns: `repeat(${layout.grid.cols}, 1.35rem)`, gridTemplateRows: `repeat(${layout.grid.rows}, 1.35rem)` }}>
        {layout.chips.map((c) => {
          const s = status[c.num];
          return (
            <span
              key={c.num}
              title={`Chip ${c.num}${s ? ` · ${s}` : ""}`}
              style={{ gridColumn: c.col + 1, gridRow: c.row + 1 }}
              className={cx("flex items-center justify-center rounded text-[8px] font-semibold tabular-nums", s ? CHIP[s] : "bg-soft text-muted")}
            >
              {c.num}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/**
 * On the job page (owner's request 2026-12-11): everything done before to the device of this job, and for a whole
 * miner to each board and part inside it now, so the technician sees at once whether it was repaired here before,
 * when, by whom and what was done, without typing any serial.
 */
export function EarlierRepairsCard({ job }: { job: { id: string; device: { id: string; kind: DeviceKind; serialNo: string } } }) {
  const h = useApi<DeviceHistory>(`/devices/${job.device.id}/history${qs({ excludeJob: job.id })}`);
  const d = h.data;
  const inside = (d?.parts ?? []).filter((p) => !p.to);
  const what = DEVICE_KIND_LABEL[job.device.kind].toLowerCase();
  const summary = !d
    ? "Loading…"
    : d.repairs
      ? `This ${what}: ${d.repairs} ${d.repairs === 1 ? "repair" : "repairs"}, last ${fmtDate(d.lastAt)}`
      : `No earlier repair of this ${what}`;
  return (
    // Opens by itself when there is something to read; keyed so it decides once the history has loaded.
    <FoldCard key={d ? "ready" : "loading"} className="mt-4" title="Earlier repairs" summary={summary} startOpen={!!d && (d.repairs > 0 || d.warn)}>
      {h.error && <Alert>{h.error.message}</Alert>}
      {d && (
        <div className="space-y-5">
          {d.fittedIn[0] && job.device.kind !== "miner" && (
            <p className="text-sm">
              {d.fittedIn[0].to ? "Was last inside" : "Inside"} miner <b>{d.fittedIn[0].minerModel}</b>{" "}
              <Link href={`/devices/${d.fittedIn[0].minerId}`} className="font-mono text-info hover:underline">
                {d.fittedIn[0].minerSerial}
              </Link>{" "}
              as {PART_SLOT_LABEL[d.fittedIn[0].slot]} ({fmtDate(d.fittedIn[0].from)} – {d.fittedIn[0].to ? fmtDate(d.fittedIn[0].to) : "now"}).
            </p>
          )}
          {d.warn && (
            <Alert tone="warn">
              {d.repairs} repairs and {d.chipsReplaced} chips replaced on this {what} (limits {d.limits.repairs} repairs or {d.limits.chips} chips).
            </Alert>
          )}
          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <b className="text-base">
                This {what} · <span className="font-mono">{job.device.serialNo}</span>
              </b>
              <Link href={`/devices/${job.device.id}`} className="text-sm font-semibold text-info hover:underline">
                Full history page
              </Link>
            </div>
            <RepairHistoryList history={d.history} empty={`No earlier repair of this ${what} on record.`} />
          </div>
          {inside.length > 0 && (
            <div>
              <b className="text-base">Parts inside, each with its own history</b>
              <div className="mt-2 flex flex-col gap-3">
                {inside.map((p) => (
                  <InsidePart key={p.id} part={p} jobId={job.id} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </FoldCard>
  );
}

/** One part inside the miner: its repairs elsewhere and before (not this job), opening to the full list. */
function InsidePart({ part, jobId }: { part: PartHistory["parts"][number]; jobId: string }) {
  const h = useApi<DeviceHistory>(`/devices/${part.id}/history${qs({ excludeJob: jobId })}`);
  const [open, setOpen] = useState(false);
  const d = h.data;
  return (
    <div className="rounded-lg border border-line p-3">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-baseline justify-between gap-2 text-left" aria-expanded={open}>
        <span>
          <b>{PART_SLOT_LABEL[part.slot]}</b> <span className="font-mono text-sm">{part.serialNo}</span>
        </span>
        <span className={cx("text-sm", d?.warn ? "font-semibold text-warn" : "text-muted")}>
          {!d
            ? "Loading…"
            : d.repairs
              ? `${d.warn ? "⚠ " : ""}${d.repairs} ${d.repairs === 1 ? "repair" : "repairs"} · ${d.chipsReplaced} chips replaced · last ${fmtDate(d.lastAt)}`
              : "No earlier repair"}
          {d && d.history.length > 0 && <span className="ml-2 text-info">{open ? "Hide" : "Details"}</span>}
        </span>
      </button>
      {open && d && (
        <div className="mt-3">
          <RepairHistoryList history={d.history} />
          <Link href={`/devices/${part.id}`} className="mt-2 inline-block text-sm font-semibold text-info hover:underline">
            Full history page
          </Link>
        </div>
      )}
    </div>
  );
}
