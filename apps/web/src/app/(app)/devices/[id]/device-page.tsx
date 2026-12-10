"use client";

import { DEVICE_KIND_LABEL, PART_SLOT_LABEL } from "@bmerc/shared";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/format";
import type { DeviceHistory } from "@/lib/types";
import { ButtonLink, Card, ErrorState, Loading, PageHeader } from "@/components/ui";
import { PartHistorySummary, RepairHistoryList } from "@/components/part-history";

/**
 * Every repair of one device or part, newest first and in full (prototype: Device history (QR); owner's request
 * 2026-12-11): its own jobs, and for a part also the jobs on the miners it was inside.
 */
export function DevicePage({ qr }: { qr?: string }) {
  const { id } = useParams<{ id: string }>();
  // From a scanned label: one request finds the device by its QR code and returns its history.
  const d = useApi<DeviceHistory>(qr ? `/devices/by-qr/${encodeURIComponent(qr)}/history` : `/devices/${id}/history`);
  const actions = (
    <>
      <ButtonLink href="/scan" variant="secondary">
        Scan another
      </ButtonLink>
      <ButtonLink href="/board" variant="secondary">
        Back to board
      </ButtonLink>
    </>
  );
  if (d.error) {
    return (
      <>
        <PageHeader title="Device history" actions={actions} />
        <ErrorState error={d.error} onRetry={d.reload} />
      </>
    );
  }
  if (!d.data) return <Loading />;
  const v = d.data;
  return (
    <>
      <PageHeader
        title="Device history"
        subtitle={`${v.qrCode ? `QR ${v.qrCode} · ` : ""}${v.model} · ${DEVICE_KIND_LABEL[v.kind]} · Serial ${v.serialNo} · ${v.customer.name}`}
        actions={
          <>
            {v.qrCode && (
              <ButtonLink href={`/devices/${v.id}/label`} variant="secondary">
                Print QR label
              </ButtonLink>
            )}
            {actions}
          </>
        }
      />
      <PartHistorySummary h={v} what={`this ${DEVICE_KIND_LABEL[v.kind].toLowerCase()}`} />
      {(v.fittedIn.length > 0 || v.parts.length > 0) && (
        <div className="mb-4 grid gap-4 md:grid-cols-2">
          {v.fittedIn.length > 0 && (
            <Card>
              <b className="text-base">Miners it has been in</b>
              <ul className="mt-2 divide-y divide-soft text-sm">
                {v.fittedIn.map((f, i) => (
                  <li key={i} className="py-2">
                    <Link href={`/devices/${f.minerId}`} className="font-mono font-semibold text-info hover:underline">
                      {f.minerSerial}
                    </Link>{" "}
                    <span className="text-muted">
                      · {f.minerModel} · {PART_SLOT_LABEL[f.slot]} · {fmtDate(f.from)} – {f.to ? fmtDate(f.to) : "inside now"}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {v.parts.length > 0 && (
            <Card>
              <b className="text-base">Parts inside, now and before</b>
              <ul className="mt-2 divide-y divide-soft text-sm">
                {v.parts.map((p) => (
                  <li key={`${p.slot}:${p.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                    <span className={p.to ? "text-muted line-through" : "text-muted"}>{PART_SLOT_LABEL[p.slot]}</span>
                    <span>
                      <Link href={`/devices/${p.id}`} className="font-mono font-semibold text-info hover:underline">
                        {p.serialNo}
                      </Link>{" "}
                      <span className="text-xs text-muted">
                        {fmtDate(p.since)} – {p.to ? fmtDate(p.to) : "inside now"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
      <div >
        <h2 className="mb-3 text-base font-bold">Each repair, newest first</h2>
        <RepairHistoryList history={v.history} />
      </div>
    </>
  );
}
