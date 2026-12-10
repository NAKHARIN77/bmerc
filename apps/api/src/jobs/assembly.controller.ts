import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { conflict, forbidden, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';
import { jobScope } from '../auth/scope.js';
import { PartsBody, partsOf, setParts } from './assembly.js';
import { canWork } from './permissions.js';

// The parts inside a whole miner, on its job (owner's feedback 2026-12-09, items 3 and 4). Whoever works on the
// job types or corrects the serials; a changed serial records the old part coming out and the new one going in.

@Controller('jobs')
export class AssemblyController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  @Roles(...COMPANY_ROLES)
  @Get(':id/assembly')
  async get(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    const db = this.db.tenant(me);
    const job = await db.job.findFirst({
      where: { AND: [{ id: parse(uuid, id) }, jobScope(me)] },
      select: { status: true, assigneeId: true, siteId: true, device: { select: { id: true, kind: true } } },
    });
    if (!job) throw notFound('Job');
    if (job.device.kind !== 'miner') return { slots: [], canEdit: false };
    const deviceId = job.device.id;
    return { slots: await this.db.tenantTx(me, (tx) => partsOf(tx, deviceId)), canEdit: canWork(me, job) };
  }

  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Put(':id/assembly')
  async put(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const parts = parse(PartsBody, body);
    const out = await this.db.tenantTx(me, async (tx) => {
      const jobId = parse(uuid, id);
      await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
      const job = await tx.job.findFirst({
        where: { AND: [{ id: jobId }, jobScope(me)] },
        select: { id: true, number: true, status: true, assigneeId: true, siteId: true, customerId: true, device: { select: { id: true, kind: true, model: true } } },
      });
      if (!job) throw notFound('Job');
      if (job.device.kind !== 'miner') throw conflict('PARTS_ONLY_MINER', 'Only a whole miner has parts inside');
      if (!canWork(me, job)) throw forbidden('You cannot change this job');
      const lines = await setParts(tx, me.companyId!, me.id, { id: job.device.id, model: job.device.model, customerId: job.customerId }, parts, { jobId: job.id, emptyClears: true });
      if (lines.length) {
        await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: job.status, actorId: me.id, note: `Parts inside: ${lines.join('; ')}` } });
      }
      return { job, lines, slots: await partsOf(tx, job.device.id) };
    });
    if (out.lines.length) {
      await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'device.parts_changed', entityType: 'job', entityId: out.job.id, after: { number: out.job.number, changes: out.lines }, ip: req.ip });
    }
    return { slots: out.slots, changes: out.lines };
  }
}
