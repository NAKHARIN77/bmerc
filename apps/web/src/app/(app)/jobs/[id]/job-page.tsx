"use client";

import { MinerSpec } from "@/components/miner-spec";
import { WorkTypeField } from "@/components/work-type";
import { ChipMapsCard } from "@/components/chip-map";
import { AssemblyCard } from "@/components/assembly";
import { EarlierRepairsCard } from "@/components/part-history";
import { JobAccessories } from "@/components/accessories";
import { JobPhotosCard } from "@/components/job-photos";
import { AddressBlock, CopyAddressButton } from "@/components/shipping-address";
import { Icon } from "@/components/icons";
import { addressLines } from "@/lib/address";
import { FaultBox, HistoryList, IconFact } from "./job-overview";
import Link from "next/link";
import type { JobStatus } from "@bmerc/shared";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import type { Assignee, ComponentResult, JobDetail } from "@/lib/types";
import { StatusChip } from "@/components/chips";
import { INVOICE_STATUS_LABEL, money } from "@/components/order-bits";
import { Alert, Button, ButtonLink, Card, ErrorState, Loading, PageHeader, Select, Table, Textarea } from "@/components/ui";

// Progress: ● for steps reached, ○ (muted) for the rest. The steps are the real stages a job goes through;
// a job that cannot be repaired shows "Rejected" where the others show "Passed QC".
const steps = (cannotRepair: boolean) => ["Received", "Repair started", cannotRepair ? "Rejected" : "Passed QC", "Returned to customer"];
const REACHED: Record<JobStatus, number> = { todo: 1, in_repair: 2, waiting_parts: 2, unrepairable: 3, qc_passed: 3, dispatched: 4 };
const ON_BENCH: JobStatus[] = ["in_repair", "waiting_parts"];
const RESULT: Record<ComponentResult, string> = { repaired: "Repaired", replaced: "Replaced", unchanged: "Not changed" };

/**
 * Job detail. What a visit needs first is at the top (the work, the device and fault, progress); photos and chip maps
 * open short and unfold when they have something or when a technician is working on the job (2026-12-06).
 */
export function JobPage() {
  const { id } = useParams<{ id: string }>();
  const { can, me } = useSession();
  const received = useSearchParams().get("received");
  const job = useApi<JobDetail>(`/jobs/${id}`);
  const bench = can("head_technician", "technician");
  // Orders are for the people who receive, bill and send back.
  const office = can("company_admin", "site_manager", "head_technician");
  const back = bench ? (
    <ButtonLink href="/board" variant="secondary">
      Back to board
    </ButtonLink>
  ) : (
    <ButtonLink href="/jobs" variant="secondary">
      Back to jobs
    </ButtonLink>
  );

  if (job.error) {
    return (
      <>
        <PageHeader title="Job" actions={back} />
        <ErrorState error={job.error} onRetry={job.reload} />
      </>
    );
  }
  if (!job.data) return <Loading />;
  const j = job.data;
  return (
    <>
      <PageHeader
        title={`Job ${j.number}`}
        subtitle={`${j.device.model} · ${j.customer.name} · ${j.site.name}`}
        actions={
          <>
            {back}
            {office && (
              <ButtonLink href={`/orders/${j.order.id}`} variant="secondary" icon="list">
                {`Order ${j.order.number}`}
              </ButtonLink>
            )}
          </>
        }
      />
      <p className="-mt-1 mb-4 text-sm text-muted">
        {j.order.items === 1 ? `The only item in order ${j.order.number}.` : `One of ${j.order.items} items in order ${j.order.number}.`}
        {office && " The invoice and the return to the customer are on the order."}
      </p>
      {received && j.status === "todo" && (
        <div className="mb-4 rounded-lg bg-[#d1fae5] px-4 py-3 font-semibold text-success">
          Job {j.number} received. It is now in the In column on the job board.
        </div>
      )}
      <WorkCard job={j} onSaved={job.reload} />
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b className="text-base">Device and fault</b>
            <StatusChip status={j.status} />
          </div>
          <div className="mt-3">
            <div className="text-lg font-bold text-navy">{j.device.model}</div>
            {j.device.minerModel && <MinerSpec model={j.device.minerModel} className="text-sm text-muted" />}
          </div>
          <div className="mt-4">
            <FaultBox fault={j.reportedFault} unrepairable={j.unrepairableReason} />
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <IconFact icon="qr" label="Serial number">
              <span className="font-mono">{j.device.serialNo}</span>
            </IconFact>
            <IconFact icon="zap" label="Hashrate">
              {j.device.hashrateTh ? `${Number(j.device.hashrateTh)} TH/s` : "—"}
            </IconFact>
            <IconFact icon="user" label="Technician">
              <TechnicianField job={j} onSaved={job.reload} />
            </IconFact>
            <IconFact icon="wrench" label="Work type">
              <WorkTypeField value={j.workType} charged={j.creditsCharged} evidence={j.workEvidence} weights={me.creditWeights} />
            </IconFact>
            <IconFact icon="printer" label="QR label">
              {j.device.qrCode ? (
                <>
                  <span className="font-mono">{j.device.qrCode}</span>
                  <Link href={`/devices/${j.device.id}/label?job=${j.id}`} className="ml-2 text-info hover:underline">
                    Print label
                  </Link>
                </>
              ) : j.status === "unrepairable" ? (
                <Link href={`/devices/${j.device.id}/label?job=${j.id}`} className="text-info hover:underline">
                  Print label
                </Link>
              ) : (
                <span className="font-normal text-muted">Made when the job passes QC or is rejected</span>
              )}
            </IconFact>
            <div className="sm:col-span-2">
              <IconFact icon="box" label="Accessories received with it (they go back with it)">
                <JobAccessories jobId={j.id} list={j.accessories} canEdit={j.can.accessories} onSaved={job.reload} />
              </IconFact>
            </div>
          </div>
          <b className="mb-2 mt-6 block text-base">Parts used</b>
          {j.parts.length === 0 ? (
            <p className="text-sm text-muted">No parts used yet</p>
          ) : (
            <ul className="divide-y divide-line">
              {j.parts.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{p.part.name}</span>
                    <span className="ml-2 text-xs text-muted">{p.part.sku}</span>
                    {p.chipMap && <span className="ml-2 text-xs text-muted">· chip map {p.chipMap.label}</span>}
                  </span>
                  <span className="font-semibold text-navy">× {p.qty}</span>
                </li>
              ))}
            </ul>
          )}
          {j.components.length > 0 && (
            <>
              <b className="mb-2 mt-6 block text-base">Work done</b>
              <Table
                rows={j.components}
                rowKey={(c) => c.id}
                columns={[
                  { header: "Component", cell: (c) => (c.serialNo ? `${c.component} (${c.replacementSerialNo ? `${c.serialNo} → ${c.replacementSerialNo}` : c.serialNo})` : c.component) },
                  { header: "Work done", cell: (c) => c.workDone ?? "—" },
                  { header: "Result", cell: (c) => RESULT[c.result] },
                ]}
              />
            </>
          )}
        </Card>
        <div className="space-y-4">
          <Card>
            <b className="text-base">Progress</b>
            <div className="mt-3 leading-[1.9]">
              {steps(j.status === "unrepairable" || !!j.unrepairableReason).map((step, i) => (
                <div key={step} className={i < REACHED[j.status] ? "" : "text-muted"}>
                  {i < REACHED[j.status] ? "●" : "○"} {step}
                </div>
              ))}
            </div>
            <div className="mt-5 flex items-center justify-between">
              <b className="text-sm">History</b>
              <span className="text-xs text-muted">Newest first</span>
            </div>
            <HistoryList events={j.events} />
          </Card>
          {j.can.bill && <InvoiceCard job={j} />}
        </div>
      </div>

      <EarlierRepairsCard job={j} />
      {j.device.kind === "miner" && <AssemblyCard jobId={j.id} startOpen={bench && ON_BENCH.includes(j.status)} />}
      <JobPhotosCard jobId={j.id} job={j} fold startOpen={bench && ON_BENCH.includes(j.status)} />
      <ChipMapsCard job={j} onSaved={job.reload} fold startOpen={bench && ON_BENCH.includes(j.status)} />
    </>
  );
}

/** The invoice of the order this job is in (admins and site managers). One invoice covers every item in the order. */
function InvoiceCard({ job: j }: { job: JobDetail }) {
  const inv = j.invoice;
  return (
    <Card>
      <b className="text-base">Invoice</b>
      <p className="mb-3 mt-1 text-sm text-muted">
        {inv
          ? `${inv.number} for order ${j.order.number} · ${money(inv.totalCents, inv.currency)} · paid ${money(inv.paidCents, inv.currency)} · ${INVOICE_STATUS_LABEL[inv.status]}`
          : `Order ${j.order.number} is not billed yet. One invoice covers ${j.order.items === 1 ? "this item" : `all ${j.order.items} items in the order`}.`}
      </p>
      {inv ? (
        <ButtonLink href={`/repair-invoices/${inv.id}`} variant="secondary">
          Open invoice
        </ButtonLink>
      ) : (
        <ButtonLink href={`/orders/${j.order.id}/invoice`} variant="secondary">
          Create invoice
        </ButtonLink>
      )}
    </Card>
  );
}

/**
 * Who holds the job. Admins, site managers and head technicians can hand it to someone else until it passes QC,
 * or take it back to the queue while it is still To Do (a job in progress must stay with someone).
 */
function TechnicianField({ job: j, onSaved }: { job: JobDetail; onSaved: () => void }) {
  const editable = j.can.assign && ["todo", "in_repair", "waiting_parts"].includes(j.status);
  const people = useApi<Assignee[]>(editable ? `/jobs/assignees?siteId=${j.site.id}` : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!editable) return <>{j.assignee?.fullName ?? "Unassigned"}</>;

  const options = [...(people.data ?? [])];
  // Keep the current holder in the list even if they are no longer at this site.
  const holder = j.assignee;
  if (holder && !options.some((p) => p.id === holder.id)) options.unshift({ id: holder.id, fullName: holder.fullName, role: null, teamId: null, team: null, openJobs: 0 });

  async function change(value: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`/jobs/${j.id}/assign`, { method: "POST", body: { assigneeId: value || null } });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="block">
      <Select aria-label="Technician" className="h-9 !w-auto min-w-[200px]" value={j.assignee?.id ?? ""} disabled={busy || !people.data} onChange={(e) => void change(e.target.value)}>
        {(j.status === "todo" || !j.assignee) && <option value="">Unassigned</option>}
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.fullName}
          </option>
        ))}
      </Select>
      {error && <span className="mt-1 block text-xs font-normal text-danger">{error}</span>}
    </span>
  );
}

/**
 * The same controls as the job's card on the job board, so a technician can move the job on from here:
 * start, write what they are repairing, record a test, pass to QC, ask for parts, give up, or return it.
 */
function WorkCard({ job: j, onSaved }: { job: JobDetail; onSaved: () => void }) {
  const { me } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<"waiting_parts" | "unrepairable" | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState(j.workNote ?? "");
  const [noteState, setNoteState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const working = j.status === "in_repair" || j.status === "waiting_parts";
  const finished = j.status === "qc_passed" || j.status === "unrepairable";
  const show = (j.can.work && (j.status === "todo" || working)) || (j.can.dispatch && finished);
  if (!show) return null;

  async function move(to: JobStatus, extra?: Record<string, string>) {
    setError(null);
    setBusy(true);
    try {
      await api(`/jobs/${j.id}/transition`, { method: "POST", body: { to, ...extra } });
      setAsk(null);
      setReason("");
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveNote() {
    if (note === (j.workNote ?? "")) return;
    setNoteState("saving");
    try {
      await api(`/jobs/${j.id}/note`, { method: "PATCH", body: { workNote: note } });
      setNoteState("saved");
      onSaved();
    } catch {
      setNoteState("error");
    }
  }

  const technician = me.role === "technician"; // technicians ask the stock keeper on the Record test page
  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <b className="text-base">Work on this job</b>
        <StatusChip status={j.status} />
      </div>
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}

      {j.status === "todo" && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-muted">Moves the job to In repair on the board.</span>
          <Button busy={busy} onClick={() => void move("in_repair")} className="lg:w-[240px]">
            Start repair
          </Button>
        </div>
      )}

      {working && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_auto]">
          <div>
            <label htmlFor="work-note" className="mb-1.5 block text-xs font-semibold text-muted">
              Currently repairing
            </label>
            <Textarea
              id="work-note"
              value={note}
              onChange={(e) => (setNote(e.target.value), setNoteState("idle"))}
              onBlur={() => void saveNote()}
              placeholder="Technician: write what you are repairing"
            />
            <div className="mt-1 h-4 text-[11px]">
              {noteState === "saving" && <span className="text-muted">Saving…</span>}
              {noteState === "saved" && <span className="text-success">Saved</span>}
              {noteState === "error" && <span className="text-danger">Not saved. Only the assigned technician can write here.</span>}
            </div>
          </div>
          <div className="flex flex-col gap-2 lg:w-[240px]">
            <ButtonLink href={`/jobs/${j.id}/test`} variant="secondary" icon="wrench">
              Record test
            </ButtonLink>
            {j.status === "in_repair" ? (
              <>
                <Button busy={busy} onClick={() => void move("qc_passed")}>
                  Close Job (Pass to QC)
                </Button>
                {technician ? (
                  <ButtonLink href={`/jobs/${j.id}/test#parts`} variant="secondary" icon="wrench">
                    Request Parts
                  </ButtonLink>
                ) : (
                  <Button variant="secondary" onClick={() => setAsk("waiting_parts")}>
                    Request Parts
                  </Button>
                )}
                <Button variant="danger" onClick={() => setAsk("unrepairable")}>
                  Reject
                </Button>
              </>
            ) : (
              <>
                <ButtonLink href="/stock" variant="secondary">
                  Check Stock Status
                </ButtonLink>
                <Button busy={busy} onClick={() => void move("in_repair")}>
                  Parts arrived
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {ask && (
        <div className="mt-4 rounded-lg bg-field p-4">
          <label htmlFor="ask-reason" className="mb-1.5 block text-sm font-semibold text-ink">
            {ask === "waiting_parts" ? "Which parts are you waiting for?" : "Reason for the reject, e.g. cannot be repaired (required)"}
          </label>
          <Textarea id="ask-reason" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus className="bg-white" />
          <div className="mt-2 flex gap-2.5">
            <Button busy={busy} onClick={() => void move(ask, ask === "unrepairable" ? { reason } : { note: reason })}>
              Save
            </Button>
            <Button variant="secondary" onClick={() => (setAsk(null), setReason(""))}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {finished && (
        <>
          <div className="mt-4 rounded-lg bg-field p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <b className="flex items-center gap-2 text-sm text-ink">
                <Icon name="truck" size={16} className="text-info" />
                Ship to
              </b>
              {addressLines(j.customer).length > 0 && <CopyAddressButton name={j.customer.name} contact={j.customer.contactName} phone={j.customer.phone} address={j.customer} />}
            </div>
            {addressLines(j.customer).length ? (
              <AddressBlock name={j.customer.name} contact={j.customer.contactName} phone={j.customer.phone} address={j.customer} />
            ) : (
              <p className="text-sm text-muted">
                No shipping address for {j.customer.name}.{" "}
                {me.role === "company_admin" && (
                  <Link className="font-semibold text-info hover:underline" href={`/customers/${j.customer.id}/edit`}>
                    Add one
                  </Link>
                )}
              </p>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-muted">{j.status === "qc_passed" ? "QC passed. Send the device back to the customer." : "Rejected. Send the device back to the customer."}</span>
            <div className="flex flex-wrap gap-2">
              {j.status === "unrepairable" && (
                <ButtonLink href={`/devices/${j.device.id}/label?job=${j.id}`} variant="secondary" icon="printer">
                  Print QR label
                </ButtonLink>
              )}
              {/* The return form on the order asks how it goes back (carrier, tracking no.). */}
              <ButtonLink href={`/orders/${j.order.id}?return=${j.id}`} icon="truck" className="lg:w-[240px]">
                Return to customer
              </ButtonLink>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
