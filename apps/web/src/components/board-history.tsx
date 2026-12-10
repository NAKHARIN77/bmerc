"use client";

import Link from "next/link";
import { PART_SLOT_LABEL } from "@bmerc/shared";
import { useApi } from "@/lib/use-api";
import { qs, useDebounced } from "@/lib/use-debounced";
import { fmtDate } from "@/lib/format";
import type { BoardHistory } from "@/lib/types";

// Board repair history (owner's request 2026-12-10): how often a board was repaired here and how many chips were
// replaced, so the shop can decide before taking it in whether it is still worth repairing.

/** The board's history once the serial has stopped changing. Null serial (or under 2 characters) skips it. */
export function useBoardHistory(serial: string | null | undefined, excludeJob?: string) {
  const typed = useDebounced((serial ?? "").trim(), 400);
  const ready = typed.length >= 2 && typed === (serial ?? "").trim();
  const h = useApi<BoardHistory>(ready ? `/boards/history${qs({ serial: typed, excludeJob })}` : null);
  return ready ? h.data ?? null : null;
}

export const boardHistoryHref = (serial: string) => `/devices/serial/${encodeURIComponent(serial)}`;

/**
 * One line about the board: nothing when it is new to us, a quiet note when it was repaired before, and an orange
 * warning when it reaches the company's limits.
 */
export function BoardHistoryNote({ h, before = false, className = "mb-4" }: { h: BoardHistory | null; before?: boolean; className?: string }) {
  if (!h) return null;
  const home = h.fittedIn?.[0];
  // Which miner this part is in, or was last in (owner's decision 2026-12-10, items 3 and 4).
  const where = home && (
    <div className={`${className} rounded-lg bg-soft px-4 py-3 text-sm text-ink`}>
      {home.to ? "Was inside" : "Inside"} miner <b>{home.minerModel}</b> SN{" "}
      <Link href={boardHistoryHref(home.minerSerial)} target="_blank" className="font-mono font-semibold text-info hover:underline">
        {home.minerSerial}
      </Link>{" "}
      as {PART_SLOT_LABEL[home.slot]}
      {home.to ? `, until ${fmtDate(home.to)}` : `, since ${fmtDate(home.from)}`}.
      {h.fittedIn.length > 1 && <span className="text-muted"> Been in {h.fittedIn.length} miners before.</span>}
    </div>
  );
  if (h.repairs === 0) return where || null;
  const text = (
    <>
      {before ? "Repaired here before" : "Repaired here"} <b>{h.repairs === 1 ? "once" : `${h.repairs} times`}</b> · <b>{h.chipsReplaced}</b> {h.chipsReplaced === 1 ? "chip" : "chips"} replaced in
      total · last {fmtDate(h.lastAt)}.{" "}
      <Link href={boardHistoryHref(h.serial)} target="_blank" className="font-semibold text-info hover:underline">
        See board history
      </Link>
    </>
  );
  if (h.warn)
    return (
      <>
      {where}
      <div role="alert" className={`${className} rounded-lg bg-[#fef3c7] px-4 py-3 text-sm text-ink`}>
        <b className="text-warn">⚠ High repair count: check this board before accepting it.</b>
        <div className="mt-0.5">
          {text} <span className="text-muted">(Warning from {h.limits.repairs} repairs or {h.limits.chips} chips, set in Company settings.)</span>
        </div>
      </div>
      </>
    );
  return (
    <>
      {where}
      <div className={`${className} rounded-lg bg-soft px-4 py-3 text-sm text-ink`}>{text}</div>
    </>
  );
}
