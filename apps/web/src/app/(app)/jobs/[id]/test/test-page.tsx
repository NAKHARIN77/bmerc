"use client";

import { JobPhotosCard } from "@/components/job-photos";
import { PartOptionList, useKnownSerial, usePartOptions, type Assembly } from "@/components/assembly";
import type { PartSlot } from "@bmerc/shared";
import { MinerSpec, boardSlots } from "@/components/miner-spec";
import { RequestList } from "@/components/part-requests";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import { qs } from "@/lib/use-debounced";
import type { Assignee, ComponentResult, JobDetail, JobRow, Page, PartRequest, StockPage, TestItem, TestValue } from "@/lib/types";
import { Alert, Button, ButtonLink, Card, ErrorState, Field, Input, Loading, PageHeader, Select, Table, Textarea } from "@/components/ui";

const ITEMS: Array<[TestItem, string]> = [
  ["hb1", "Hashboard 1"],
  ["hb2", "Hashboard 2"],
  ["hb3", "Hashboard 3"],
  ["ctrl", "Control board"],
  ["psu", "Power supply"],
  ["fan", "Cooling fans"],
];
const VALUE_LABEL: Record<TestValue, string> = { not_tested: "Not tested", pass: "Pass", fail: "Fail", absent: "Not in this device" };
const SLOT_ITEM: Record<PartSlot, TestItem> = { hb1: "hb1", hb2: "hb2", hb3: "hb3", ctrl: "ctrl", psu: "psu" };

/**
 * The parts to test, from what came in (owner's request 2026-12-16): a whole miner tests the parts entered at intake
 * (Parts inside) and its fans; a lone board or PSU tests just that. Nothing entered: all six, as before.
 * Null while the miner's parts are still loading.
 */
function useTestItems(j: JobDetail): TestItem[] | null {
  const miner = j.device.kind === "miner";
  const a = useApi<Assembly>(miner ? `/jobs/${j.id}/assembly` : null);
  const all = ITEMS.map(([k]) => k);
  switch (j.device.kind) {
    case "hashboard":
      return ["hb1"];
    case "control_board":
      return ["ctrl"];
    case "psu":
      return ["psu"];
    case "miner": {
      if (a.error) return all;
      if (!a.data) return null;
      const inside = a.data.slots.filter((s) => s.part).map((s) => SLOT_ITEM[s.slot]);
      return inside.length ? [...inside, "fan"] : all;
    }
    default:
      return all;
  }
}
const today = () => new Date().toLocaleDateString("en-CA"); // yyyy-mm-dd in local time

/** Test record (technician): results per board before QC, plus the boards and parts used on the job. */
export function TestPage() {
  const { id } = useParams<{ id: string }>();
  const job = useApi<JobDetail>(`/jobs/${id}`);
  if (job.error) return <ErrorState error={job.error} onRetry={job.reload} />;
  if (!job.data) return <Loading />;
  return <TestForm key={job.data.id} job={job.data} reload={job.reload} />;
}

function TestForm({ job: j, reload }: { job: JobDetail; reload: () => void }) {
  const router = useRouter();
  const { me, can } = useSession();
  const last = j.tests[0];
  const [testedOn, setTestedOn] = useState(today());
  const [testedBy, setTestedBy] = useState(me.id);
  const [work, setWork] = useState(last?.workDone ?? j.workNote ?? "");
  const [results, setResults] = useState<Record<TestItem, TestValue>>(last?.results ?? { hb1: "not_tested", hb2: "not_tested", hb3: "not_tested", ctrl: "not_tested", psu: "not_tested", fan: "not_tested" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lead = can("company_admin", "site_manager", "head_technician");
  const people = useApi<Assignee[]>(lead ? `/jobs/assignees?siteId=${j.site.id}` : null);
  const open = useApi<Page<JobRow>>(`/jobs${qs({ active: "true", limit: 100 })}`);
  const jobs = (open.data?.items ?? []).filter((x) => (x.status === "in_repair" || x.status === "waiting_parts") && (lead || x.assignee?.id === me.id));
  const testable = j.can.work && (j.status === "in_repair" || j.status === "waiting_parts");
  const items = useTestItems(j);
  const shown = ITEMS.filter(([k]) => !items || items.includes(k));
  const allPass = shown.length > 0 && shown.every(([k]) => results[k] === "pass");
  const knownSerial = useKnownSerial(j);

  const sentResults = () =>
    Object.fromEntries(ITEMS.map(([k]) => [k, !items || items.includes(k) ? (results[k] === "absent" ? "not_tested" : results[k]) : "absent"]));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ passed: boolean; status: string }>(`/jobs/${j.id}/tests`, {
        method: "POST",
        // Parts not in this device are sent as absent, so they do not hold the job back from QC.
        body: { testedOn, testedById: testedBy === me.id ? undefined : testedBy, workDone: work, results: sentResults() },
      });
      router.replace(r.status === "qc_passed" ? `/devices/${j.device.id}/label?job=${j.id}` : "/board");
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const testers = [{ id: me.id, fullName: me.fullName }, ...(people.data ?? []).filter((p) => p.id !== me.id)];

  return (
    <>
      <PageHeader
        title={`Test record: ${j.number}`}
        subtitle={`${j.device.model} · ${j.customer.name} · Record test results before QC`}
        actions={
          <ButtonLink href="/board" variant="secondary">
            Back to board
          </ButtonLink>
        }
      />
      {!testable && (
        <div className="mb-4">
          <Alert tone="warn">{j.status === "todo" ? "Start the repair before recording a test." : "This job is not in repair, so it cannot be tested."}</Alert>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <Field label="Job">
            {(fid) => (
              <Select id={fid} value={j.id} onChange={(e) => router.push(`/jobs/${e.target.value}/test`)}>
                {!jobs.some((x) => x.id === j.id) && (
                  <option value={j.id}>
                    {j.number} · {j.device.model}
                  </option>
                )}
                {jobs.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.number} · {x.device.model}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Field label="Test date">{(fid) => <Input id={fid} type="date" value={testedOn} max={today()} onChange={(e) => setTestedOn(e.target.value)} />}</Field>
            <Field label="Tested by">
              {(fid) => (
                <Select id={fid} value={testedBy} onChange={(e) => setTestedBy(e.target.value)}>
                  {testers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Field label="Work done (parts replaced or changed)">
            {(fid) => <Textarea id={fid} value={work} onChange={(e) => setWork(e.target.value)} placeholder="e.g. Replaced 3 BM1398 chips on hashboard 1" />}
          </Field>
        </Card>
        <Card>
          <b className="text-base">Test results</b>
          <div className="mt-2">
            {shown.map(([k, itemLabel]) => {
              const label = j.device.kind === "hashboard" ? "Hashboard" : itemLabel;
              // The serial entered at intake (Parts inside), or the lone part's own, so the result is tied to the right part.
              const sn = j.device.kind === "miner" ? knownSerial(itemLabel) : j.device.serialNo;
              return (
              <div key={k} className="flex items-center justify-between border-b border-soft py-2.5">
                <span>
                  {label}
                  {sn && <span className="ml-2 font-mono text-xs text-muted">SN {sn}</span>}
                </span>
                <div className="w-[140px] flex-none">
                  <Select aria-label={label} className="h-9" value={results[k] === "absent" ? "not_tested" : results[k]} onChange={(e) => setResults((r) => ({ ...r, [k]: e.target.value as TestValue }))}>
                    {(["not_tested", "pass", "fail"] as const).map((v) => (
                      <option key={v} value={v}>
                        {VALUE_LABEL[v]}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              );
            })}
          </div>
          {items && items.length < ITEMS.length && (
            <p className="mt-2 text-xs text-muted">
              Not in this device: {ITEMS.filter(([k]) => !items.includes(k)).map(([, l]) => l).join(", ")}.
              {j.device.kind === "miner" ? " From the parts entered at intake (Parts inside on the job)." : ""}
            </p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-muted">If every item listed is Pass, the job moves to Completed / QC. Any Fail sends it back to In repair.</p>
          {error && (
            <div className="mt-3">
              <Alert>{error}</Alert>
            </div>
          )}
          <div className="mt-4 flex justify-end">
            <Button busy={busy} disabled={!testable || !items} onClick={save}>
              {allPass ? "Save test and print label" : "Save test"}
            </Button>
          </div>
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Boards job={j} editable={j.can.work && j.status !== "todo"} reload={reload} />
        <Parts job={j} reload={reload} />
      </div>
      <JobPhotosCard jobId={j.id} job={j} />
    </>
  );
}

type Comp = { component: string; serialNo: string; replacementSerialNo: string; workDone: string; result: ComponentResult };
const blank = (): Comp => ({ component: "", serialNo: "", replacementSerialNo: "", workDone: "", result: "repaired" });

/** Serials of the boards worked on, so a board sent in alone later still shows its history. */
function Boards({ job: j, editable, reload }: { job: JobDetail; editable: boolean; reload: () => void }) {
  const mm = j.device.minerModel;
  const slots = boardSlots(mm);
  const chip = mm?.chipModel ?? null;
  const [rows, setRows] = useState<Comp[]>(() =>
    j.components.length
      ? j.components.map((c) => ({ component: c.component, serialNo: c.serialNo ?? "", replacementSerialNo: c.replacementSerialNo ?? "", workDone: c.workDone ?? "", result: c.result }))
      : [blank()],
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const knownSerial = useKnownSerial(j);
  const partOpts = usePartOptions(j, slots);
  const set = (i: number, k: keyof Comp, v: string) =>
    setRows((r) =>
      r.map((x, n) => {
        if (n !== i) return x;
        // Picking a board fills in its serial when it is already known (Parts inside), so it is not typed twice.
        if (k === "component" && !x.serialNo) return { ...x, component: v, serialNo: knownSerial(v) };
        return { ...x, [k]: v };
      }),
    );

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/jobs/${j.id}/components`, {
        method: "PUT",
        body: rows.filter((r) => r.component.trim()).map((r) => ({ ...r, serialNo: r.serialNo || null, replacementSerialNo: r.replacementSerialNo || null, workDone: r.workDone || null })),
      });
      setMsg({ ok: true, text: "Saved" });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <b className="text-base">Boards worked on</b>
      <p className="mb-3 mt-1 text-xs text-muted">Write the serial of each board. If you fitted a new board, add its serial too, so its history can be found later.</p>
      {mm && (
        <div className="mb-3 rounded-lg border border-soft px-3 py-2">
          <b className="text-[13px]">{mm.name}</b>
          <MinerSpec model={mm} />
        </div>
      )}
      {rows.map((r, i) => (
        <div key={i} className="mb-3 grid gap-2 rounded-lg bg-[#f6f8ff] p-3 sm:grid-cols-2">
          <Select aria-label="Board or part" value={r.component} disabled={!editable} onChange={(e) => set(i, "component", e.target.value)}>
            <option value="">Which board or part?</option>
            <PartOptionList known={partOpts.known} other={[...partOpts.other, ...(r.component && !slots.includes(r.component) && !partOpts.known.some((k) => k.value === r.component) ? [{ value: r.component, label: r.component }] : [])]} />
          </Select>
          <Select aria-label="Result" value={r.result} disabled={!editable} onChange={(e) => set(i, "result", e.target.value)}>
            <option value="repaired">Repaired</option>
            <option value="replaced">Replaced</option>
            <option value="unchanged">Not changed</option>
          </Select>
          <Input aria-label="Board serial" placeholder="Board serial" value={r.serialNo} disabled={!editable} onChange={(e) => set(i, "serialNo", e.target.value.toUpperCase())} />
          <Input aria-label="New board serial" placeholder="New board serial (if replaced)" disabled={!editable || r.result !== "replaced"} value={r.replacementSerialNo} onChange={(e) => set(i, "replacementSerialNo", e.target.value.toUpperCase())} />
          <Input aria-label="Work done on this board" className="sm:col-span-2" placeholder={r.component.startsWith("Hashboard") && chip ? `e.g. Replaced 3 ${chip} chips` : "e.g. Replaced 3 chips"} value={r.workDone} disabled={!editable} onChange={(e) => set(i, "workDone", e.target.value)} />
          {editable && rows.length > 1 && (
            <Button variant="ghost" className="h-8 justify-start sm:col-span-2" onClick={() => setRows((x) => x.filter((_, n) => n !== i))}>
              Remove
            </Button>
          )}
        </div>
      ))}
      {editable && (
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="secondary" onClick={() => setRows((x) => [...x, blank()])}>
            + Add board
          </Button>
          <Button busy={busy} onClick={save}>
            Save boards
          </Button>
          {msg && <span className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</span>}
        </div>
      )}
    </Card>
  );
}

/** Take parts from the job's site stock (or put them back). */
function Parts({ job: j, reload }: { job: JobDetail; reload: () => void }) {
  const asking = !j.can.parts && j.can.requestParts; // technicians ask; leads and stock keepers take
  const stock = useApi<StockPage>(j.can.parts || asking ? `/stock?siteId=${j.site.id}&limit=100` : null);
  const requests = useApi<PartRequest[]>(`/part-requests?jobId=${j.id}&status=all`);
  // Opening this job's parts list counts as seeing the answers to your requests on it.
  const answered = (requests.data ?? []).some((r) => r.status === "approved" || r.status === "rejected");
  useEffect(() => {
    if (answered) void api("/part-requests/news/seen", { method: "POST", body: { jobId: j.id } }).catch(() => {});
  }, [answered, j.id]);
  const [note, setNote] = useState("");
  const [partId, setPartId] = useState("");
  const [qty, setQty] = useState("1");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Asking may be for parts that ran out, so every stocked part shows; taking needs some left.
  const available = (stock.data?.items ?? []).filter((r) => asking || r.qty > 0);
  // Parts made for this miner model first, then parts with no model set (fans, paste, or not yet linked), then the rest.
  const mid = j.device.minerModel?.id;
  const fits = mid ? available.filter((r) => r.part.modelIds.includes(mid)) : [];
  const anyModel = available.filter((r) => r.part.modelIds.length === 0);
  const others = available.filter((r) => r.part.modelIds.length > 0 && !(mid && r.part.modelIds.includes(mid)));

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      reload();
      stock.reload();
      requests.reload();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <b id="parts" className="scroll-mt-24 text-base">
        Parts used
      </b>
      <div className="mt-3">
        <Table
          rows={j.parts}
          rowKey={(p) => p.id}
          empty="No parts used yet"
          columns={[
            { header: "Part", cell: (p) => (p.chipMap ? <>{p.part.name} <span className="text-xs text-muted">· chip map {p.chipMap.label}</span></> : p.part.name) },
            { header: "Qty", emphasis: true, cell: (p) => `${p.qty} ${p.part.unit}` },
            ...(j.can.parts
              ? [
                  {
                    header: "",
                    className: "text-right",
                    cell: (p: JobDetail["parts"][number]) =>
                      p.chipMap ? (
                        <span className="text-xs text-muted">Clear on the chip map to return</span>
                      ) : (
                        <Button variant="ghost" className="h-8" disabled={!!busy} onClick={() => run(p.id, () => api(`/jobs/${j.id}/parts/${p.id}`, { method: "DELETE" }))}>
                          Return to stock
                        </Button>
                      ),
                  },
                ]
              : []),
          ]}
        />
      </div>
      {(j.can.parts || asking) && (
        <form
          className="mt-4 flex flex-wrap items-end gap-2.5"
          onSubmit={async (e) => {
            e.preventDefault();
            const done = asking
              ? await run("add", () => api(`/jobs/${j.id}/part-requests`, { method: "POST", body: { partId, qty: Number(qty), note: note.trim() || undefined } }))
              : await run("add", () => api(`/jobs/${j.id}/parts`, { method: "POST", body: { partId, qty: Number(qty) } }));
            if (done) {
              setPartId("");
              setQty("1");
              setNote("");
            }
          }}
        >
          <div className="min-w-[200px] flex-1">
            <label htmlFor="part-pick" className="mb-1.5 block text-xs font-medium text-muted">
              {asking ? `Ask the stock keeper for a part (${j.site.name})` : `Use a part from ${j.site.name} stock`}
            </label>
            <Select id="part-pick" value={partId} onChange={(e) => setPartId(e.target.value)} required>
              <option value="">{stock.data ? (available.length ? "Pick a part…" : "No parts in stock at this site") : "Loading…"}</option>
              {fits.length > 0 && (
                <optgroup label={`Fits ${j.device.model}`}>
                  {fits.map((r) => (
                    <option key={r.part.id} value={r.part.id}>
                      {r.part.name} · {r.qty} left
                    </option>
                  ))}
                </optgroup>
              )}
              {anyModel.length > 0 && (
                <optgroup label="No model set (fans, paste…)">
                  {anyModel.map((r) => (
                    <option key={r.part.id} value={r.part.id}>
                      {r.part.name} · {r.qty} left
                    </option>
                  ))}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label="For other models">
                  {others.map((r) => (
                    <option key={r.part.id} value={r.part.id}>
                      {r.part.name} · {r.qty} left
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </div>
          <div className="w-20">
            <label htmlFor="part-qty" className="mb-1.5 block text-xs font-medium text-muted">
              Qty
            </label>
            <Input id="part-qty" type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} required />
          </div>
          {asking && (
            <div className="min-w-[160px] flex-1">
              <label htmlFor="part-note" className="mb-1.5 block text-xs font-medium text-muted">
                Note (optional)
              </label>
              <Input id="part-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. for hashboard 2" />
            </div>
          )}
          <Button type="submit" busy={busy === "add"} disabled={!partId}>
            {asking ? "Send request" : "Use part"}
          </Button>
        </form>
      )}
      {asking && <p className="mt-2 text-xs text-muted">The job moves to Waiting for parts until the stock keeper gives the parts. They then appear above and in the invoice.</p>}
      {(requests.data ?? []).length > 0 && (
        <div className="mt-4">
          <b className="text-[13px]">Part requests</b>
          <div className="mt-2">
            <RequestList rows={requests.data ?? []} busy={busy} run={run} showJob={false} />
          </div>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
    </Card>
  );
}
