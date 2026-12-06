import type { Prisma } from '../generated/prisma/client.js';
import type { AuthUser } from './auth-user.js';

// Who sees what inside a company (design doc section 4). RLS already limits rows to the
// company; these filters narrow it further by role. Add them to every tenant query.
//
//   company_admin                 whole company
//   site_manager, stock_keeper    sites linked in user_sites
//   head_technician, technician   their team's site: unassigned jobs and jobs held by teammates

const NOTHING = { id: { in: [] as string[] } };

/** Sites the user may see, from role, team and site_managers. Computed once per request. */
export function resolveSiteIds(
  role: AuthUser['role'],
  teamSiteId: string | null | undefined,
  managedSiteIds: string[],
): string[] | null {
  switch (role) {
    case 'company_admin':
      return null;
    case 'site_manager':
    case 'stock_keeper':
      return managedSiteIds;
    case 'head_technician':
    case 'technician':
      return teamSiteId ? [teamSiteId] : [];
    default:
      return [];
  }
}

export function siteScope(user: AuthUser): Prisma.SiteWhereInput {
  return user.siteIds === null ? {} : { id: { in: user.siteIds } };
}

export function jobScope(user: AuthUser): Prisma.JobWhereInput {
  if (user.siteIds === null) return {};
  if (user.role === 'head_technician' || user.role === 'technician') {
    if (!user.teamId) return NOTHING;
    // Head technician: the whole team. Technician: own jobs plus unassigned ones to pick up.
    const mine = user.role === 'technician' ? { assigneeId: user.id } : { assignee: { teamId: user.teamId } };
    return { siteId: { in: user.siteIds }, OR: [{ assigneeId: null }, mine] };
  }
  return { siteId: { in: user.siteIds } };
}

/**
 * Orders are seen by site: whoever may see the site sees what customers sent there. The items inside an order
 * still follow jobScope, so a head technician opens only their own team's items.
 */
export function orderScope(user: AuthUser): Prisma.RepairOrderWhereInput {
  return user.siteIds === null ? {} : { siteId: { in: user.siteIds } };
}

/** True when the user may see this site at all. */
export const canSeeSite = (user: AuthUser, siteId: string) => user.siteIds === null || user.siteIds.includes(siteId);
