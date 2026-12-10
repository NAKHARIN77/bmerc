"use client";

import { DEVICE_KIND_LABEL, PART_SLOT_LABEL } from "@bmerc/shared";
import { boardHistoryHref } from "@/components/board-history";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { BoardHistory } from "@/lib/types";
import { NoAccess } from "@/components/app-shell";
import { RepairHistoryList } from "@/components/part-history";
import { ButtonLink, Card, ErrorState, Loading, PageHeader } from "@/components/ui";

/**
 * /devices/serial/[serial]: everything we know about one serial number, for any part (a miner, a hashboard, a control
 * board, a PSU). How often it was repaired here and how many chips were replaced (owner's request 2026-12-10), and
 * each repair in full, whether it came in on its own or inside a miner (owner's request 2026-12-11).
 */
export function BoardHistoryPage() {
  const { serial: raw } = useParams<{ serial: string }>();
  const serial = decodeURIComponent(raw);
  const { me, can } = useSession();
  const h = useApi<BoardHistory>(me.role ? `/boards/history?serial=${encodeURIComponent(serial)}` : null);
  if (!me.role) return <NoAccess />;
  const actions = (
    <span className="flex flex-wrap gap-2.5">
      <ButtonLink href="/devices" variant="secondary">
        Search again
      </ButtonLink>
      <ButtonLink href="/scan" variant="secondary" icon="qr">
        Scan another
      </ButtonLink>
    </span>
  );
  if (h.error) {
    return (
      <>
        <PageHeader title="Repair history" subtitle={`SN ${serial}`} actions={actions} />
        <ErrorState error={h.error} onRetry={h.reload} />
      </>
    );
  }
  if (!h.data) return <Loading />;
  const d = h.data;

  return (
    <>
      <PageHeader title="Repair history" subtitle={`SN ${d.serial}`} actions={actions} />
      <AssemblyFacts d={d} />

      {d.repairs === 0 && (
        <Card className="mb-4">
          <b className="text-base">No repairs on record for this serial</b>
          <p className="mt-1 text-sm text-muted">
            {d.devices.length > 0 || d.fittedIn.length > 0 ? (
              <>
                SN <span className="font-mono">{d.serial}</span> is on record, but it has not been repaired here yet.
              </>
            ) : (
              <>
                Nothing with SN <span className="font-mono">{d.serial}</span> was repaired here: no device or part with this serial, and no chip map with this board serial. A
                board repaired at another shop has no record here.
              </>
            )}
          </p>
          {can("company_admin", "site_manager", "head_technician") && (
            <div className="mt-4">
              <ButtonLink href="/orders/new">+ New order</ButtonLink>
            </div>
          )}
        </Card>
      )}
      <div >
        {d.repairs > 0 && (
          <>
            {d.warn && (
              <div role="alert" className="mb-4 rounded-xl bg-[#fef3c7] px-5 py-4 text-ink">
                <b className="text-warn">⚠ High repair count: check this part before accepting it.</b>
                <p className="mt-1 text-sm">
                  The warning shows from {d.limits.repairs} repairs or {d.limits.chips} chips replaced.{" "}
                  {can("company_admin") ? (
                    <Link href="/settings/company" className="font-semibold text-info hover:underline">
                      Change the limits
                    </Link>
                  ) : (
                    "A company admin sets the limits in Company settings."
                  )}
                </p>
              </div>
            )}
            <div className="mb-4 grid gap-3 sm:grid-cols-4">
              <Stat label="Repairs here" value={d.repairs} warn={d.repairs >= d.limits.repairs} />
              <Stat label="Chips replaced in total" value={d.chipsReplaced} warn={d.chipsReplaced >= d.limits.chips} />
              <Stat label="Chip positions reworked" value={d.positions} hint="Different places on the board" />
              <Stat label="Days since last repair" value={d.daysSinceLast ?? 0} hint={d.lastAt ? `Last ${fmtDate(d.lastAt)}` : undefined} />
            </div>
          </>
        )}

        {d.devices.length > 0 && (
          <Card className="mb-4">
            <b className="text-base">Record</b>
            <ul className="mt-2 space-y-1 text-sm">
              {d.devices.map((x) => (
                <li key={x.id}>
                  <Link href={`/devices/${x.id}`} className="font-semibold text-info hover:underline">
                    {x.model}
                  </Link>{" "}
                  <span className="text-muted">
                    · {DEVICE_KIND_LABEL[x.kind]} · SN <span className="font-mono">{x.serialNo}</span>
                    {x.qrCode ? ` · QR ${x.qrCode}` : ""} · {x.customer.name}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {d.history.length > 0 && (
          <>
            <h2 className="mb-3 mt-2 text-base font-bold">Each repair, newest first</h2>
            <RepairHistoryList history={d.history} />
          </>
        )}
      </div>
    </>
  );
}

function Stat({ label, value, warn, hint }: { label: string; value: number; warn?: boolean; hint?: string }) {
  return (
    <Card>
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-1 text-3xl font-bold ${warn ? "text-warn" : "text-navy"}`}>{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </Card>
  );
}

/**
 * Items 3 and 4 of the 2026-12-09 feedback. A part: the miners it has been in. A whole miner: what is inside it now.
 * Each serial opens its own history.
 */
function AssemblyFacts({ d }: { d: BoardHistory }) {
  if (!d.fittedIn.length && !d.parts.length) return null;
  return (
    <div className="mb-4 grid gap-4 md:grid-cols-2">
      {d.fittedIn.length > 0 && (
        <Card>
          <b className="text-base">Miners this part has been in</b>
          <ul className="mt-2 divide-y divide-soft text-sm">
            {d.fittedIn.map((f, i) => (
              <li key={i} className="py-2">
                <Link href={boardHistoryHref(f.minerSerial)} className="font-mono font-semibold text-info hover:underline">
                  {f.minerSerial}
                </Link>{" "}
                <span className="text-muted">
                  · {f.minerModel} · {PART_SLOT_LABEL[f.slot]}
                </span>
                <div className="text-[13px] text-muted">
                  {fmtDate(f.from)} – {f.to ? fmtDate(f.to) : <b className="text-success">inside now</b>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {d.parts.length > 0 && (
        <Card>
          <b className="text-base">Parts inside this miner, now and before</b>
          <ul className="mt-2 divide-y divide-soft text-sm">
            {d.parts.map((p) => (
              <li key={`${p.slot}:${p.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                <span className="text-muted">{PART_SLOT_LABEL[p.slot]}</span>
                <span>
                  <Link href={boardHistoryHref(p.serialNo)} className="font-mono font-semibold text-info hover:underline">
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
  );
}
