"use client";

import { JOB_STATUS_LABEL } from "@bmerc/shared";
import { useState, type ReactNode } from "react";
import { fmtDateTime } from "@/lib/format";
import type { JobDetail } from "@/lib/types";
import { Icon, type IconName } from "@/components/icons";

// "Device and fault" on the job page (owner's request 2026-12-04): small grey icons and plain text; only the
// reported fault stands out.

/** One fact: a small grey icon, the label, the value. */
export function IconFact({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2.5">
      <Icon name={icon} size={16} className="mt-0.5 flex-none text-muted" />
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted">{label}</div>
        <div className="break-words text-sm font-medium text-ink">{children}</div>
      </div>
    </div>
  );
}

/** The reported fault: the one thing a technician must read first. */
export function FaultBox({ fault, unrepairable }: { fault: string | null; unrepairable: string | null }) {
  return (
    <div className="flex flex-col gap-1.5 border-l-[3px] border-danger pl-3">
      <div className="text-xs text-muted">Reported fault</div>
      <div className="text-[15px] font-semibold text-ink">{fault ?? "Not given"}</div>
      {unrepairable && <div className="text-sm text-danger">Cannot repair: {unrepairable}</div>}
    </div>
  );
}

type HistoryEvent = JobDetail["events"][number];
const SHOWN = 5;

/** Job history in the original plain style, newest first; the latest few show and the rest open on request. */
export function HistoryList({ events }: { events: HistoryEvent[] }) {
  const [all, setAll] = useState(false);
  const rows = [...events].reverse();
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <>
      <ol className="mt-2 space-y-3 border-l-2 border-soft pl-4 text-sm">
        {shown.map((e) => (
          <li key={e.id}>
            <div className="font-semibold text-ink">
              {e.fromStatus === null ? "Received" : e.fromStatus === e.toStatus ? (e.note ?? "Updated") : JOB_STATUS_LABEL[e.toStatus]}
            </div>
            {e.note && e.fromStatus !== e.toStatus && (e.fromStatus !== null || e.note !== "Device received") && <div className="text-ink">{e.note}</div>}
            <div className="text-xs text-muted">
              {fmtDateTime(e.createdAt)}
              {e.by ? ` · ${e.by}` : ""}
            </div>
          </li>
        ))}
      </ol>
      {rows.length > SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 text-sm font-semibold text-info outline-none hover:underline">
          {all ? "Show less" : `Show all (${rows.length})`}
        </button>
      )}
    </>
  );
}
