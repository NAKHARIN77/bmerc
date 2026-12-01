/** How much of a plan limit is used: "Credits this month 42 of 100 (42%)" over a bar. No bar when the plan has no limit. */
export function UsageBar({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const pct = limit ? Math.min(100, Math.round((used * 100) / limit)) : 0;
  const tone = pct >= 100 ? "bg-danger" : pct >= 80 ? "bg-warn" : "bg-info";
  return (
    <div className="py-2">
      <div className="flex flex-wrap justify-between gap-x-3 text-[13px] text-muted">
        <span>{label}</span>
        <span>
          <b className="text-navy">{used}</b>
          {limit === null ? " · no limit" : ` of ${limit} (${pct}%)`}
        </span>
      </div>
      {limit !== null && (
        <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-[#eef1f8]" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
          <div className={`h-3 rounded-full ${tone}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {limit !== null && pct >= 100 && <div className="mt-1 text-xs font-semibold text-danger">Limit reached. Choose a bigger plan to add more.</div>}
    </div>
  );
}
