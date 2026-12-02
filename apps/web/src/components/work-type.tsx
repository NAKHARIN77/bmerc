"use client";

import { WORK_TYPE_LABEL, type CreditWeights, type WorkType } from "@bmerc/shared";

const credits = (n: number) => `${n} credit${n === 1 ? "" : "s"}`;

/** "Board repair · 5 credits" */
export const workTypeText = (t: WorkType, weights?: CreditWeights | null) => (weights ? `${WORK_TYPE_LABEL[t]} · ${credits(weights[t])}` : WORK_TYPE_LABEL[t]);

/**
 * On the job page. Nobody picks the work type (owner's decision 2026-12-02): it comes from what is recorded on the
 * job (boards replaced or repaired, parts used, chips replaced) and is fixed when the job passes QC.
 * Before QC this shows what it would be now, and why.
 */
export function WorkTypeField({
  value,
  charged,
  evidence,
  weights,
}: {
  value: WorkType;
  charged: number;
  evidence: { workType: WorkType; reason: string } | null;
  weights?: CreditWeights | null;
}) {
  if (evidence)
    return (
      <span>
        {WORK_TYPE_LABEL[evidence.workType]} so far
        <span className="block text-[13px] font-normal text-muted">
          {evidence.reason}. {weights ? `${credits(weights[evidence.workType])} when it passes QC. ` : ""}Set by what is recorded on the job.
        </span>
      </span>
    );
  return (
    <span>
      {WORK_TYPE_LABEL[value]}
      <span className="block text-[13px] font-normal text-muted">{charged > 0 ? `${credits(charged)} used` : "No credits used"}</span>
    </span>
  );
}
