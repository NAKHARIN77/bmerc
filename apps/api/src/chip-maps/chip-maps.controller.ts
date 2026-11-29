import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { conflict, forbidden, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';
import { jobScope } from '../auth/scope.js';
import type { TenantTx } from '../prisma/tenant.js';
import { canWork } from '../jobs/permissions.js';
import { getBoardDesign, listBoardDesigns } from './taas.js';

const text = (max: number) => z.string().trim().max(max);
const CHIP_STATES = ['bad', 'replaced', 'suspect'] as const;
const MAX_MAPS_PER_JOB = 10;

const ListQuery = z.object({ q: text(100).optional(), asicModel: text(50).optional() });
const CreateBody = z.object({
  designId: z.uuid(),
  label: text(60).min(1),
  boardSerialNo: text(120).nullable().optional(),
});
const UpdateBody = z.object({
  label: text(60).min(1).optional(),
  boardSerialNo: text(120).nullable().optional(),
  note: text(2000).nullable().optional(),
  chipStatus: z.record(z.string().regex(/^\d{1,4}$/), z.enum(CHIP_STATES)).optional(),
});

/** TAAS hashboard layouts, for picking the board a chip map is drawn on. */
@Controller('board-designs')
export class BoardDesignsController {
  @Roles(...COMPANY_ROLES)
  @Get()
  list(@Query() query: unknown) {
    return listBoardDesigns(parse(ListQuery, query));
  }

  @Roles(...COMPANY_ROLES)
  @Get(':id')
  get(@Param('id') id: string) {
    return getBoardDesign(parse(uuid, id));
  }
}

/** Chip maps on a job: one per hashboard worked on, drawn from a TAAS board design. */
@Controller('jobs')
export class ChipMapsController {
  constructor(private readonly db: DbService) {}

  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Post(':id/chip-maps')
  async create(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(CreateBody, body);
    // Fetch outside the transaction: TAAS can take a moment and the job row stays locked meanwhile otherwise.
    const design = await getBoardDesign(b.designId);
    return this.db.tenantTx(me, async (tx) => {
      const job = await this.writableJob(tx, me, id);
      if ((await tx.jobChipMap.count({ where: { jobId: job.id } })) >= MAX_MAPS_PER_JOB) {
        throw conflict('CHIP_MAP_LIMIT', `A job can have at most ${MAX_MAPS_PER_JOB} chip maps`);
      }
      return tx.jobChipMap.create({
        data: {
          companyId: me.companyId!, jobId: job.id, label: b.label, boardSerialNo: b.boardSerialNo || null,
          taasDesignId: design.id, designVersion: design.version, designName: design.name,
          layout: { grid: design.grid, chips: design.chips, tempSensors: design.tempSensors, asicModel: design.asicModel, manufacturer: design.manufacturer },
          createdById: me.id,
        },
        select: { id: true },
      });
    });
  }

  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Put(':id/chip-maps/:mapId')
  async update(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('mapId') mapId: string, @Body() body: unknown) {
    const b = parse(UpdateBody, body);
    await this.db.tenantTx(me, async (tx) => {
      const job = await this.writableJob(tx, me, id);
      const map = await tx.jobChipMap.findFirst({ where: { id: parse(uuid, mapId), jobId: job.id }, select: { id: true, layout: true } });
      if (!map) throw notFound('Chip map');
      if (b.chipStatus) {
        const nums = new Set(((map.layout as { chips?: Array<{ num: number }> }).chips ?? []).map((c) => String(c.num)));
        const unknown = Object.keys(b.chipStatus).filter((k) => !nums.has(k));
        if (unknown.length) throw conflict('UNKNOWN_CHIP', `Chip ${unknown[0]} is not on this board`);
      }
      await tx.jobChipMap.update({
        where: { id: map.id },
        data: {
          ...(b.label !== undefined && { label: b.label }),
          ...(b.boardSerialNo !== undefined && { boardSerialNo: b.boardSerialNo || null }),
          ...(b.note !== undefined && { note: b.note || null }),
          ...(b.chipStatus !== undefined && { chipStatus: b.chipStatus }),
        },
      });
    });
    return { ok: true };
  }

  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Delete(':id/chip-maps/:mapId')
  @HttpCode(204)
  async remove(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('mapId') mapId: string) {
    await this.db.tenantTx(me, async (tx) => {
      const job = await this.writableJob(tx, me, id);
      const { count } = await tx.jobChipMap.deleteMany({ where: { id: parse(uuid, mapId), jobId: job.id } });
      if (!count) throw notFound('Chip map');
    });
  }

  /** The job, locked, if this user may still change its work record (same rule as components and notes). */
  private async writableJob(tx: TenantTx, me: AuthUser, id: string) {
    const jobId = parse(uuid, id);
    await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
    const job = await tx.job.findFirst({ where: { AND: [{ id: jobId }, jobScope(me)] }, select: { id: true, status: true, assigneeId: true, siteId: true } });
    if (!job) throw notFound('Job');
    if (!canWork(me, job) || (me.role === 'technician' && job.assigneeId !== me.id)) throw forbidden('You cannot change this job');
    return job;
  }
}
