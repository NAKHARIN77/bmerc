import { Body, Controller, Param, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { conflict, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { jobScope } from '../auth/scope.js';
import type { JobStatus } from '../generated/prisma/enums.js';
import { AccessoriesBody, accessoriesLine, tidyAccessories, type Accessory } from './accessories.js';

// Accessories received with an item (accessories.ts), corrected on the job by the staff who receive orders, until
// the item goes back to the customer.

const INTAKE_ROLES = ['company_admin', 'site_manager', 'head_technician'] as const;

/** Who may change the accessories of a job, and until when (the job detail's `can.accessories`). */
export const canEditAccessories = (me: AuthUser, status: JobStatus) => (INTAKE_ROLES as readonly string[]).includes(me.role ?? '') && status !== 'dispatched';

@Controller('jobs')
export class AccessoriesController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  @Roles(...INTAKE_ROLES)
  @Put(':id/accessories')
  async put(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const list = tidyAccessories(parse(AccessoriesBody, body));
    const out = await this.db.tenantTx(me, async (tx) => {
      const jobId = parse(uuid, id);
      await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
      const job = await tx.job.findFirst({ where: { AND: [{ id: jobId }, jobScope(me)] }, select: { id: true, number: true, status: true, accessories: true } });
      if (!job) throw notFound('Job');
      if (job.status === 'dispatched') throw conflict('JOB_CLOSED', 'This item is back with the customer');
      const before = (job.accessories ?? []) as Accessory[];
      const changed = accessoriesLine(before) !== accessoriesLine(list);
      if (changed) {
        await tx.job.update({ where: { id: job.id }, data: { accessories: list } });
        await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: job.status, actorId: me.id, note: `Accessories: ${accessoriesLine(list)}` } });
      }
      return { job, before, changed };
    });
    if (out.changed) {
      await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'job.accessories_changed', entityType: 'job', entityId: out.job.id, before: { accessories: out.before }, after: { number: out.job.number, accessories: list }, ip: req.ip });
    }
    return { accessories: list };
  }
}
