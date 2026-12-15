"use client";

import { DEVICE_KIND_LABEL } from "@bmerc/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { DeviceMatch } from "@/lib/types";
import { NoAccess } from "@/components/app-shell";
import { BoardHistoryNote, boardHistoryHref, useBoardHistory } from "@/components/board-history";
import { RepairHistoryList } from "@/components/part-history";
import { Button, ButtonLink, Card, CellLink, ErrorState, Input, Loading, PageHeader, Table } from "@/components/ui";

const PAY = { unpaid: "Unpaid", partial: "Part paid", paid: "Paid", void: "Void" } as const;
const money = (cents: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);

/** Look up every job by the serial of a miner or a single board (boards repaired inside a miner show up too). */
export function DevicesPage() {
  const { me, can } = useSession();
  const router = useRouter();
  const [text, setText] = useState("");
  const [serial, setSerial] = useState("");
  const found = useApi<DeviceMatch[]>(me.role && serial.length >= 2 ? `/devices/search?serial=${encodeURIComponent(serial)}` : null);
  // A board serial also gets its chip repair count (and the high repair warning), with a link to its full history.
  const board = useBoardHistory(me.role ? serial : null);
  if (!me.role) return <NoAccess />;

  return (
    <>
      <PageHeader
        title="Device repair history"
        subtitle="Look up a device by its serial, a job or order number, or its QR code. Boards repaired inside a miner show up too"
        actions={
          <>
            {can("company_admin", "site_manager", "head_technician") && <ButtonLink href="/orders/new">+ New order</ButtonLink>}
          </>
        }
      />
      <Card className="mx-auto mb-4 max-w-[680px]">
        <form
          className="flex gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSerial(text.trim());
          }}
        >
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Serial (e.g. JYZZB3BBCJABG0123), job (TK-…), order (RO-…) or QR code (BMERC-…)" aria-label="Serial, job, order or QR code" autoFocus />
          <Button type="submit" disabled={text.trim().length < 2}>
            Search
          </Button>
        </form>
      </Card>
      {serial && <div ><BoardHistoryNote h={board} /></div>}
      {!serial ? null : found.error ? (
        <ErrorState error={found.error} onRetry={found.reload} />
      ) : !found.data ? (
        <Loading />
      ) : board && board.history.length > 0 ? (
        // An exact serial of any part (miner, hashboard, control board, PSU): every repair in full, including the
        // ones it had inside a miner (owner's request 2026-12-11).
        <div >
          {found.data.length > 0 && <Matches found={found.data} />}
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold">
              Every repair of SN <span className="font-mono">{board.serial}</span>, newest first
            </h2>
            <CellLink href={boardHistoryHref(board.serial)}>Open as a page</CellLink>
          </div>
          <RepairHistoryList history={board.history} />
        </div>
      ) : (
        <>
          {found.data.length > 0 && <Matches found={found.data} />}
          <Table
            rows={found.data.flatMap((d) => d.jobs.map((j) => ({ ...j, device: d })))}
            rowKey={(j) => j.id}
            onRowClick={(j) => router.push(`/jobs/${j.id}`)}
            empty="Nothing found. Check the serial, job number, order number or QR code"
            columns={[
              { header: "Job", className: "whitespace-nowrap", cell: (j) => <CellLink href={`/jobs/${j.id}`}>{j.number}</CellLink> },
              { header: "Date", className: "whitespace-nowrap", cell: (j) => fmtDate(j.receivedAt) },
              { header: "Fault", cell: (j) => j.reportedFault ?? "—" },
              { header: "Parts used", cell: (j) => (j.parts.length ? j.parts.map((p) => `${p.part.name} x${p.qty}`).join(", ") : "—") },
              { header: "Labor / parts cost", className: "whitespace-nowrap", cell: (j) => (j.invoice && j.invoice.status !== "void" ? money(j.invoice.totalCents, j.invoice.currency) : "Not billed") },
              { header: "Payment", cell: (j) => (j.invoice && j.invoice.status !== "void" ? PAY[j.invoice.status] : "—") },
            ]}
          />
        </>
      )}
    </>
  );
}

/** What the search found: each device or part, opening its own history. */
function Matches({ found }: { found: DeviceMatch[] }) {
  return (
    <p className="mb-3 text-sm text-muted">
      {found.map((d, i) => (
        <span key={d.id}>
          {i > 0 && " · "}
          <CellLink href={`/devices/${d.id}`}>
            {DEVICE_KIND_LABEL[d.kind]} {d.serialNo}
          </CellLink>{" "}
          ({d.model}, {d.customer.name}
          {d.matchedBoard ? `, board inside: ${d.matchedBoard}` : ""})
        </span>
      ))}
    </p>
  );
}
