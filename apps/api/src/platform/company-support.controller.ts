import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';
import { ApiError, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { changed } from '../common/diff.js';
import { isCountry } from '../common/region.js';
import { CurrentUser, PlatformOnly } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';
import type { Role } from '../generated/prisma/enums.js';
import { UsersService } from '../users/users.service.js';

// Account support for companies (owner's decision 2026-12-04, "plan A"): the platform owner can fix a company's
// details and help its staff get in (reset link, invite again, role, on/off). Still no access to customers, jobs,
// stock or invoices to customers. Every change is in the company's own audit log, made by the platform owner.

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const CompanyPatch = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    legalName: optionalText(200),
    billingEmail: z.email().nullable().optional(),
    country: z.string({ error: 'Choose a country' }).refine(isCountry, 'Choose a country').optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Nothing to update');

const role = z.enum(COMPANY_ROLES as [Role, ...Role[]]);
const UserPatch = z
  .object({
    fullName: z.string().trim().min(2).max(200).optional(),
    role: role.optional(),
    teamId: z.uuid().nullable().optional(),
    siteIds: z.array(z.uuid()).max(500).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Nothing to update');

const companySelect = { id: true, name: true, legalName: true, billingEmail: true, country: true } as const;

@Controller('platform/companies')
@PlatformOnly()
export class CompanySupportController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly users: UsersService,
  ) {}

  /**
   * The owner acting for one company with the rights of its admin, for the staff rules (last admin, seats, team and
   * site checks) and row-level security. Shown to the company as "BMERC support".
   */
  private async asCompany(me: AuthUser, id: string): Promise<AuthUser> {
    const companyId = parse(uuid, id);
    const c = await this.db.raw.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!c) throw notFound('Company');
    return { ...me, companyId, role: 'company_admin', isPlatformAdmin: false, teamId: null, siteIds: null, fullName: 'BMERC support' };
  }

  /** Staff of the company, with its teams and sites for changing a role. */
  @Get(':id/staff')
  async staff(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    const as = await this.asCompany(me, id);
    const db = this.db.tenant(as);
    const [users, teams, sites] = await Promise.all([
      this.users.list(as),
      db.team.findMany({ select: { id: true, name: true, siteId: true }, orderBy: { name: 'asc' } }),
      db.site.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    return { users, teams, sites };
  }

  @Patch(':id')
  async updateCompany(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const as = await this.asCompany(me, id);
    const data = parse(CompanyPatch, body);
    const before = await this.db.raw.company.findUniqueOrThrow({ where: { id: as.companyId! }, select: companySelect });
    const after = await this.db.raw.company.update({ where: { id: as.companyId! }, data, select: companySelect });
    await this.audit.log({
      companyId: as.companyId, actorUserId: me.id, action: 'platform.company_updated', entityType: 'company', entityId: as.companyId!,
      before: changed(before, data), after: changed(after, data), ip: req.ip,
    });
    return after;
  }

  @Patch(':id/users/:userId')
  async updateUser(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('userId') userId: string, @Body() body: unknown, @Req() req: Request) {
    return this.users.update(await this.asCompany(me, id), parse(uuid, userId), parse(UserPatch, body), req.ip);
  }

  @Post(':id/users/:userId/deactivate')
  @HttpCode(200)
  async deactivate(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('userId') userId: string, @Req() req: Request) {
    return this.users.setActive(await this.asCompany(me, id), parse(uuid, userId), false, req.ip);
  }

  @Post(':id/users/:userId/activate')
  @HttpCode(200)
  async activate(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('userId') userId: string, @Req() req: Request) {
    return this.users.setActive(await this.asCompany(me, id), parse(uuid, userId), true, req.ip);
  }

  @Post(':id/users/:userId/resend-invite')
  @HttpCode(200)
  async resendInvite(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('userId') userId: string, @Req() req: Request) {
    return this.users.resendInvite(await this.asCompany(me, id), parse(uuid, userId), req.ip);
  }

  /** Emails the user a link to choose a new password. Only for people who have already set one (others: invite again). */
  @Post(':id/users/:userId/send-password-reset')
  @HttpCode(200)
  async sendReset(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('userId') userId: string, @Req() req: Request) {
    const as = await this.asCompany(me, id);
    const target = await this.users.get(as, parse(uuid, userId));
    if (!target.isActive) throw new ApiError(HttpStatus.CONFLICT, 'USER_INACTIVE', 'Activate this user first');
    if (target.status === 'invited') throw new ApiError(HttpStatus.CONFLICT, 'NOT_ACCEPTED', 'This person has not set a password yet. Send the invite again instead');
    const emailSent = await this.auth.sendPasswordReset(target.id);
    await this.audit.log({ companyId: as.companyId, actorUserId: me.id, action: 'platform.password_reset_sent', entityType: 'user', entityId: target.id, after: { emailSent }, ip: req.ip });
    return { emailSent };
  }
}
