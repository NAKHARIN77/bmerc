import { DEFAULT_CREDIT_WEIGHTS, WORK_TYPES, type CreditWeights } from './credits.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { withTenantTx } from '../prisma/tenant.js';
import { conflict } from './http.js';

export interface Limits {
  plan: { code: string; name: string } | null;
  maxUsers: number | null; // null = no limit
  maxSites: number | null;
  /** Credits per month (null = no limit). Each job uses credits by its work type when it passes QC. */
  maxJobsPerMonth: number | null;
  creditWeights: CreditWeights;
}

/** Weights from stored JSON; anything missing or invalid falls back to the defaults. */
export function weightsOf(json: unknown): CreditWeights {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  return Object.fromEntries(
    WORK_TYPES.map((t) => [t, Number.isInteger(o[t]) && (o[t] as number) >= 0 ? (o[t] as number) : DEFAULT_CREDIT_WEIGHTS[t]]),
  ) as CreditWeights;
}

type Override = Partial<Record<'maxUsers' | 'maxSites' | 'maxJobsPerMonth', number | null>>;

/** Plan limits with the platform owner's per-company overrides ("Edit limits") applied. */
export async function limitsFor(prisma: PrismaClient, companyId: string): Promise<Limits> {
  const sub = await prisma.subscription.findUnique({ where: { companyId }, include: { plan: true } });
  if (!sub) return { plan: null, maxUsers: null, maxSites: null, maxJobsPerMonth: null, creditWeights: DEFAULT_CREDIT_WEIGHTS };
  const o = (sub.overrideLimits ?? {}) as Override;
  const pick = (k: keyof Override) => (k in o ? (o[k] ?? null) : sub.plan[k]);
  return {
    plan: { code: sub.plan.code, name: sub.plan.name },
    maxUsers: pick('maxUsers'),
    maxSites: pick('maxSites'),
    maxJobsPerMonth: pick('maxJobsPerMonth'),
    // Fixed when the plan was bought (subscription copy); the plan's own weights only for older rows.
    creditWeights: weightsOf(sub.creditWeights ?? sub.plan.creditWeights),
  };
}

/** First day of the current month (UTC). Credits are counted from here for the monthly quota. */
export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/**
 * A deactivated user keeps their seat for this many days (owner's decision 2026-12-02, test TID-054): otherwise a
 * company could switch people on and off to have more staff than the plan allows. Reactivating them is always fine.
 */
export const SEAT_HOLD_DAYS = 30;
const DAY_MS = 86_400_000;

/** Users who take a seat: everyone active, plus anyone deactivated in the last 30 days. */
const seatWhere = (companyId: string, now = new Date()) => ({
  companyId,
  OR: [{ isActive: true }, { deactivatedAt: { gt: new Date(now.getTime() - SEAT_HOLD_DAYS * DAY_MS) } }],
});

/** True when this user still holds a seat after being deactivated, so turning them back on needs no free seat. */
export const holdsSeat = (u: { isActive: boolean; deactivatedAt: Date | null }, now = new Date()) =>
  u.isActive || (!!u.deactivatedAt && u.deactivatedAt.getTime() > now.getTime() - SEAT_HOLD_DAYS * DAY_MS);

export async function usageFor(prisma: PrismaClient, companyId: string) {
  const users = await prisma.user.count({ where: seatWhere(companyId) });
  const [sites, creditsThisMonth] = await withTenantTx(prisma, companyId, async (tx) => [
    await tx.site.count({ where: { status: { not: 'inactive' } } }),
    (await tx.job.aggregate({ where: { chargedAt: { gte: monthStart() } }, _sum: { creditsCharged: true } }))._sum.creditsCharged ?? 0,
  ] as const);
  return { users, sites, creditsThisMonth };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export async function assertSeat(prisma: PrismaClient, companyId: string) {
  const { maxUsers } = await limitsFor(prisma, companyId);
  if (maxUsers === null) return;
  const used = await prisma.user.count({ where: seatWhere(companyId) });
  if (used >= maxUsers) {
    // The next seat to come free: the earliest deactivation still inside the 30 days.
    const next = await prisma.user.findFirst({
      where: { companyId, isActive: false, deactivatedAt: { gt: new Date(Date.now() - SEAT_HOLD_DAYS * DAY_MS) } },
      orderBy: { deactivatedAt: 'asc' },
      select: { fullName: true, deactivatedAt: true },
    });
    const freeOn = next?.deactivatedAt ? new Date(next.deactivatedAt.getTime() + SEAT_HOLD_DAYS * DAY_MS) : null;
    const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const when = next && freeOn ? ` A seat frees up on ${day(freeOn)}, ${SEAT_HOLD_DAYS} days after ${next.fullName} was deactivated.` : ' Deactivate someone first; their seat frees up 30 days later.';
    throw conflict('QUOTA_USERS', `Your plan allows ${plural(maxUsers, 'user')}.${when} Upgrade the plan to add someone now`, { limit: maxUsers, used, freeOn });
  }
}

/** Sites in setup or active count toward the plan; inactive sites do not. */
export async function assertSiteSlot(prisma: PrismaClient, companyId: string) {
  const { maxSites } = await limitsFor(prisma, companyId);
  if (maxSites === null) return;
  const { sites } = await usageFor(prisma, companyId);
  if (sites >= maxSites) {
    throw conflict('QUOTA_SITES', `Your plan allows ${plural(maxSites, 'site')}. Upgrade the plan or set another site to inactive first`, { limit: maxSites, used: sites });
  }
}
