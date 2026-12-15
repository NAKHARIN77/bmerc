import { Body, Controller, Delete, HttpCode, Param, Patch, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { TrackingService } from '../tracking/tracking.service.js';
import { conflict, forbidden, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { limitsFor } from '../common/limits.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';
import { jobScope } from '../auth/scope.js';
import { JobStatus, ComponentResult, WorkType } from '../generated/prisma/enums.js';
import { REPEAT_DAYS, creditsFor } from '../common/credits.js';
import type { TenantTx } from '../prisma/tenant.js';
import { moveStock } from '../stock/ledger.js';
import { canAssign, canDispatch, canReceive, canUseParts, canWork } from './permissions.js';
import { addressText } from './shipping.js';
import { PartsBody, setParts, slotOfComponent } from './assembly.js';
import { canMove, newQrCode } from './workflow.js';
import { CustomerEmail, ItemBody, assertAssignee, assertCanReceive, intakeContext, openOrder, receiveItem } from './intake.js';
import { workTypeOf } from './work-type.js';

const text = (max: number) => z.string().trim().max(max);

// One device with its customer and site: the old single-device intake. It opens an order with one item.
const ReceiveBody = ItemBody.extend({ customerId: z.uuid(), siteId: z.uuid(), customerEmail: CustomerEmail });
const AssignBody = z.object({ assigneeId: z.uuid().nullable() });
const TransitionBody = z.object({ to: z.enum(JobStatus), note: text(2000).optional(), reason: text(2000).optional() });
const NoteBody = z.object({ workNote: text(4000).nullable() });
const PartBody = z.object({ partId: z.uuid(), qty: z.number().int().min(1).max(10_000) });
const ComponentsBody = z
  .array(
    z.object({
      component: text(120).min(1),
      serialNo: text(120).toUpperCase().nullable().optional(),
      replacementSerialNo: text(120).toUpperCase().nullable().optional(),
      workDone: text(1000).nullable().optional(),
      result: z.enum(ComponentResult),
    }),
  )
  .max(30);

// absent: not in this device (a miner that came in with two hashboards, a lone board): left out of the QC decision
// (owner's request 2026-12-16).
const Result = z.enum(['pass', 'fail', 'not_tested', 'absent']);
// Hashboards 1-3, control board, power supply, cooling fans (prototype "Test record").
const TestBody = z.object({
  testedOn: z.iso.date(),
  testedById: z.uuid().optional(),
  workDone: text(2000).optional(),
  results: z.object({ hb1: Result, hb2: Result, hb3: Result, ctrl: Result, psu: Result, fan: Result }),
});
// reprint: the label was printed before and is printed again on purpose (lost or damaged label).
const PrintedBody = z.object({ copies: z.number().int().min(1).max(100).default(1), reprint: z.boolean().default(false) });

const MSG_REQUIRED = { waiting_parts: 'Say which parts you are waiting for', unrepairable: 'Give the reason for the reject' } as const;

@Controller('jobs')
export class JobActionsController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly tracking: TrackingService,
  ) {}

  /**
   * Receive one device at a site. It comes in as an order with one item; POST /orders takes several items at once.
   */
  @Roles('company_admin', 'site_manager', 'head_technician')
  @Post()
  async receive(@CurrentUser() me: AuthUser, @Body() body: unknown, @Req() req: Request) {
    const { customerId, siteId, customerEmail, ...item } = parse(ReceiveBody, body);
    if (!canReceive(me, siteId)) throw forbidden('You cannot receive devices at this site');
    const ctx = await intakeContext(this.db, me.companyId!);
    const job = await this.db.tenantTx(me, async (tx) => {
      await assertCanReceive(tx, ctx, { siteId, customerId, customerEmail });
      const order = await openOrder(tx, me, ctx, { customerId, siteId });
      const created = await receiveItem(tx, this.db, me, ctx, order, item);
      return { ...created, orderId: order.id, orderNumber: order.number };
    });
    await this.audit.log({ companyId: ctx.companyId, actorUserId: me.id, action: 'job.created', entityType: 'job', entityId: job.id, after: { number: job.number, order: job.orderNumber, customerId, siteId, ...item }, ip: req.ip });
    this.tracking.notify(me.companyId, 'received', [job.id]);
    return job;
  }

  @Roles('company_admin', 'site_manager', 'head_technician')
  @Post(':id/assign')
  async assign(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const { assigneeId } = parse(AssignBody, body);
    const result = await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (!canAssign(me, job)) throw conflict('JOB_CLOSED', 'This job is closed');
      if (assigneeId === job.assigneeId) return { job, name: null };
      let name: string | null = null;
      if (assigneeId) name = await assertAssignee(tx, this.db, me, assigneeId, job.siteId);
      else if (job.status !== 'todo') throw conflict('ASSIGNEE_REQUIRED', 'A job in progress must stay assigned. Reassign it instead');
      await tx.job.update({ where: { id: job.id }, data: { assigneeId } });
      await tx.jobEvent.create({
        data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: job.status, actorId: me.id, note: name ? `Assigned to ${name}` : 'Unassigned' },
      });
      return { job, name };
    });
    await this.audit.log({
      companyId: me.companyId, actorUserId: me.id, action: 'job.assigned', entityType: 'job', entityId: result.job.id,
      before: { assigneeId: result.job.assigneeId }, after: { assigneeId }, ip: req.ip,
    });
    return { ok: true };
  }

  /** Move a job along the board. Not allowed moves return 409 so the card goes back. */
  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Post(':id/transition')
  async transition(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(TransitionBody, body);
    const weights = b.to === 'qc_passed' ? (await limitsFor(this.db.raw, me.companyId!)).creditWeights : null;
    const out = await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (!canMove(job.status, b.to)) {
        throw conflict('BAD_TRANSITION', `A job cannot go from ${label(job.status)} to ${label(b.to)}`, { from: job.status, to: b.to });
      }
      if (b.to === 'dispatched' ? !canDispatch(me, job) : !canWork(me, job)) throw forbidden('You cannot change this job');

      const data: Record<string, unknown> = { status: b.to };
      let assignee = job.assigneeId;
      if (b.to === 'in_repair' && !assignee) {
        if (me.role !== 'technician' && me.role !== 'head_technician') {
          throw conflict('ASSIGNEE_REQUIRED', 'Assign a technician before starting the repair');
        }
        assignee = me.id; // picking up an unassigned job
        data.assigneeId = me.id;
      }
      const note = b.to === 'unrepairable' ? (b.reason ?? b.note) : b.note;
      if ((b.to === 'waiting_parts' || b.to === 'unrepairable') && !note) {
        throw conflict('NOTE_REQUIRED', MSG_REQUIRED[b.to]);
      }
      if (b.to === 'unrepairable') data.unrepairableReason = note;
      if (b.to === 'qc_passed') Object.assign(data, { qcPassedAt: new Date() }, await this.charge(tx, job, weights!));
      if (b.to === 'dispatched') {
        // Sent back on its own (from the board): still a shipment, so the order's shipping history is complete.
        // Carrier and tracking number can be added on the order page.
        const now = new Date();
        const j = await tx.job.findUniqueOrThrow({
          where: { id: job.id },
          select: { orderId: true, customer: { select: { addressLine1: true, addressLine2: true, city: true, province: true, postalCode: true, country: true } } },
        });
        const shipment = await tx.shipment.create({ data: { companyId: me.companyId!, orderId: j.orderId, address: addressText(j.customer), shippedAt: now, createdById: me.id }, select: { id: true } });
        Object.assign(data, { dispatchedAt: now, shipmentId: shipment.id });
      }

      let qrCode: string | null = null;
      // A rejected device gets its QR code too (owner's request 2026-12-16): its label shows why it was not repaired.
      if (b.to === 'qc_passed' || b.to === 'unrepairable') qrCode = await this.ensureQr(tx, job.deviceId);

      const done = await tx.job.updateMany({ where: { id: job.id, status: job.status }, data });
      if (done.count !== 1) throw conflict('STALE', 'Someone else changed this job. Reload and try again');
      await tx.jobEvent.create({
        data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: b.to, actorId: me.id, note: note ?? null },
      });
      return { job, assignee, qrCode };
    });
    await this.audit.log({
      companyId: me.companyId, actorUserId: me.id, action: 'job.status_changed', entityType: 'job', entityId: out.job.id,
      before: { status: out.job.status }, after: { status: b.to, note: b.note ?? b.reason ?? null }, ip: req.ip,
    });
    this.tracking.notify(me.companyId, 'update', [out.job.id]);
    return { status: b.to, assigneeId: out.assignee, qrCode: out.qrCode };
  }

  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Patch(':id/note')
  async note(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const { workNote } = parse(NoteBody, body);
    await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (!canWork(me, job) || (me.role === 'technician' && job.assigneeId !== me.id)) throw forbidden('You cannot change this job');
      const before = await tx.job.findUnique({ where: { id: job.id }, select: { workNote: true } });
      const text = workNote?.trim() || null;
      if ((before?.workNote ?? null) === text) return;
      await tx.job.update({ where: { id: job.id }, data: { workNote: text } });
      // Each saved note also goes into the job history, so writing over it never loses what was done.
      if (text) {
        await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: job.status, actorId: me.id, note: `Repair note: ${text}` } });
      }
    });
    return { ok: true };
  }

  /** Use parts from the job's site stock. Refused when not enough are left. */
  @Roles(...COMPANY_ROLES)
  @Post(':id/parts')
  async addPart(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(PartBody, body);
    const out = await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (!canUseParts(me, job)) throw forbidden('You cannot use parts on this job');
      const part = await tx.part.findUnique({ where: { id: b.partId }, select: { id: true, isActive: true, name: true } });
      if (!part) throw notFound('Part');
      if (!part.isActive) throw conflict('PART_INACTIVE', 'This part is no longer in the catalog');
      const m = await moveStock(tx, {
        companyId: me.companyId!, siteId: job.siteId, partId: part.id, type: 'out', delta: -b.qty, jobId: job.id, reason: `Used in ${job.number}`, actorId: me.id,
      });
      const jp = await tx.jobPart.create({ data: { companyId: me.companyId!, jobId: job.id, partId: part.id, qty: b.qty, movementId: m.movementId }, select: { id: true } });
      return { job, part, jp, m };
    });
    await this.audit.log({
      companyId: me.companyId, actorUserId: me.id, action: 'stock.out', entityType: 'part', entityId: out.part.id,
      before: { qty: out.m.before }, after: { qty: out.m.after, jobId: out.job.id }, ip: req.ip,
    });
    return { id: out.jp.id, left: out.m.after };
  }

  /** Put parts back: a reverse movement, the original ledger entry stays. */
  @Roles(...COMPANY_ROLES)
  @Delete(':id/parts/:jpId')
  @HttpCode(204)
  async removePart(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('jpId') jpId: string, @Req() req: Request) {
    const out = await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (!canUseParts(me, job)) throw forbidden('You cannot change parts on this job');
      const jp = await tx.jobPart.findFirst({ where: { id: parse(uuid, jpId), jobId: job.id }, select: { id: true, partId: true, qty: true, chipMap: { select: { label: true } } } });
      if (!jp) throw notFound('Part on this job');
      // Chips a chip map took follow the chips marked replaced on it (chip-stock.ts): they go back from there.
      if (jp.chipMap) throw conflict('CHIP_MAP_PART', `These chips come from the chip map ${jp.chipMap.label}. Clear the replaced chips there to return them`);
      const m = await moveStock(tx, {
        companyId: me.companyId!, siteId: job.siteId, partId: jp.partId, type: 'in', delta: jp.qty, jobId: job.id, reason: `Returned from ${job.number}`, actorId: me.id,
      });
      await tx.jobPart.delete({ where: { id: jp.id } });
      return { jp, m, job };
    });
    await this.audit.log({
      companyId: me.companyId, actorUserId: me.id, action: 'stock.in', entityType: 'part', entityId: out.jp.partId,
      before: { qty: out.m.before }, after: { qty: out.m.after, jobId: out.job.id }, ip: req.ip,
    });
  }

  /** Replace the list of boards and parts worked on (serials go into device history search). */
  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Put(':id/components')
  async components(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const rows = parse(ComponentsBody, body);
    await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (!canWork(me, job) || (me.role === 'technician' && job.assigneeId !== me.id)) throw forbidden('You cannot change this job');
      await tx.jobComponent.deleteMany({ where: { jobId: job.id } });
      if (rows.length) {
        await tx.jobComponent.createMany({
          data: rows.map((r) => ({
            companyId: me.companyId!, jobId: job.id, component: r.component, serialNo: r.serialNo || null,
            replacementSerialNo: r.result === 'replaced' ? r.replacementSerialNo || null : null, workDone: r.workDone || null, result: r.result,
          })),
        });
      }
      // A board replaced here is also the new part inside the miner (owner's feedback 2026-12-10: no typing twice).
      const swaps: PartsBody = {};
      for (const r of rows) {
        const slot = slotOfComponent(r.component);
        if (slot && r.result === 'replaced' && r.replacementSerialNo?.trim()) swaps[slot] = r.replacementSerialNo.trim();
      }
      if (Object.keys(swaps).length) {
        const j = await tx.job.findUniqueOrThrow({ where: { id: job.id }, select: { customerId: true, device: { select: { id: true, kind: true, model: true } } } });
        if (j.device.kind === 'miner') {
          const lines = await setParts(tx, me.companyId!, me.id, { id: j.device.id, model: j.device.model, customerId: j.customerId }, swaps, { jobId: job.id, emptyClears: false });
          if (lines.length) {
            await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: job.status, actorId: me.id, note: `Parts inside: ${lines.join('; ')}` } });
          }
        }
      }
    });
    return { ok: true };
  }

  /**
   * Record a bench test (prototype "Test record"). Every item passing moves an in-repair job to Completed / QC
   * (and issues the QR code); any failure keeps or puts it back in repair.
   */
  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Post(':id/tests')
  async test(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(TestBody, body);
    const values = Object.values(b.results);
    const passed = values.some((v) => v === 'pass') && values.every((v) => v === 'pass' || v === 'absent');
    const weights = passed ? (await limitsFor(this.db.raw, me.companyId!)).creditWeights : null;
    const out = await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (!canWork(me, job) || (me.role === 'technician' && job.assigneeId !== me.id)) throw forbidden('You cannot change this job');
      if (job.status !== 'in_repair' && job.status !== 'waiting_parts') {
        throw conflict('BAD_TRANSITION', 'Only a job in repair or waiting for parts can be tested');
      }
      const testedById = b.testedById ?? me.id;
      if (testedById !== me.id) await assertAssignee(tx, this.db, me, testedById, job.siteId);
      await tx.jobTest.create({
        data: { companyId: me.companyId!, jobId: job.id, testedOn: new Date(b.testedOn), testedById, workDone: b.workDone || null, results: b.results, passed },
      });
      let to: JobStatus | null = null;
      if (passed && job.status === 'in_repair') to = 'qc_passed';
      if (!passed && job.status === 'waiting_parts') to = 'in_repair';
      let qrCode: string | null = null;
      const fails = Object.entries(b.results).filter(([, v]) => v === 'fail').map(([k]) => k);
      const note = passed ? 'Test passed' : fails.length ? `Test failed: ${fails.join(', ')}` : 'Test recorded (not complete)';
      if (to) {
        if (to === 'qc_passed') qrCode = await this.ensureQr(tx, job.deviceId);
        await tx.job.update({ where: { id: job.id }, data: { status: to, ...(to === 'qc_passed' ? { qcPassedAt: new Date(), ...(await this.charge(tx, job, weights!)) } : {}) } });
      }
      await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: to ?? job.status, actorId: me.id, note } });
      return { job, to, qrCode };
    });
    if (out.to) {
      this.tracking.notify(me.companyId, 'update', [out.job.id]);
      await this.audit.log({
        companyId: me.companyId, actorUserId: me.id, action: 'job.status_changed', entityType: 'job', entityId: out.job.id,
        before: { status: out.job.status }, after: { status: out.to, note: 'bench test' }, ip: req.ip,
      });
    }
    return { passed, status: out.to ?? out.job.status, qrCode: out.qrCode };
  }

  /** "Mark as printed": the label print history on the Print QR label page. */
  @Roles(...COMPANY_ROLES)
  @Post(':id/label/printed')
  async printed(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const { copies, reprint } = parse(PrintedBody, body ?? {});
    await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (job.status !== 'qc_passed' && job.status !== 'dispatched' && job.status !== 'unrepairable') {
        throw conflict('NOT_QC_PASSED', 'Only jobs that passed QC or were rejected can print a label');
      }
      // A second "printed" for the same job must be a deliberate reprint, so repeated clicks do not fill the history.
      if (!reprint && (await tx.qrPrintLog.count({ where: { jobId: job.id } })) > 0) {
        throw conflict('ALREADY_PRINTED', 'This label is already marked as printed. Use Reprint to print it again');
      }
      await tx.qrPrintLog.create({ data: { companyId: me.companyId!, jobId: job.id, printedBy: me.id, copies } });
    });
    return { ok: true };
  }

  /**
   * The device's QR code for a job that may print a label, made now if it has none: a job rejected before rejects
   * got a code (2026-12-16) prints its label this way.
   */
  @Roles(...COMPANY_ROLES)
  @Post(':id/label/code')
  async labelCode(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    const qrCode = await this.db.tenantTx(me, async (tx) => {
      const job = await this.lockJob(tx, me, id);
      if (job.status !== 'qc_passed' && job.status !== 'dispatched' && job.status !== 'unrepairable') {
        throw conflict('NOT_QC_PASSED', 'Only jobs that passed QC or were rejected can print a label');
      }
      return this.ensureQr(tx, job.deviceId);
    });
    return { qrCode };
  }

  /** Lock the job row for this transaction and load it within the user's scope (404 if out of scope). */
  private async lockJob(tx: TenantTx, me: AuthUser, id: string) {
    const jobId = parse(uuid, id);
    await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
    const job = await tx.job.findFirst({
      where: { AND: [{ id: jobId }, jobScope(me)] },
      select: { id: true, number: true, status: true, assigneeId: true, siteId: true, deviceId: true },
    });
    if (!job) throw notFound('Job');
    return job;
  }

  /**
   * Credits for a job that passes QC (decided 2026-11-24): the weight of its work type, from the weights the
   * company bought. The work type comes from what was recorded on the job (work-type.ts, decided 2026-12-02), not
   * from a choice. The same device passing QC again within REPEAT_DAYS counts as one job at the highest weight.
   */
  private async charge(tx: TenantTx, job: { id: string; deviceId: string }, weights: Record<WorkType, number>) {
    const now = new Date();
    const since = new Date(now.getTime() - REPEAT_DAYS * 86_400_000);
    const { workType } = await workTypeOf(tx, job.id);
    const before = await tx.job.aggregate({ where: { deviceId: job.deviceId, id: { not: job.id }, chargedAt: { gte: since } }, _sum: { creditsCharged: true } });
    return { workType, creditsCharged: creditsFor(weights[workType], before._sum.creditsCharged ?? 0), chargedAt: now };
  }

  /** The device gets its QR code at its first QC pass or reject and keeps it for later jobs. */
  private async ensureQr(tx: TenantTx, deviceId: string) {
    const d = await tx.device.findUniqueOrThrow({ where: { id: deviceId }, select: { qrCode: true } });
    if (d.qrCode) return d.qrCode;
    for (let i = 0; i < 5; i++) {
      const code = newQrCode();
      const taken = await tx.device.findFirst({ where: { qrCode: code }, select: { id: true } });
      if (taken) continue;
      await tx.device.update({ where: { id: deviceId }, data: { qrCode: code } });
      return code;
    }
    throw conflict('QR_FAILED', 'Could not create a QR code. Try again');
  }
}

const LABEL: Record<JobStatus, string> = {
  todo: 'In', in_repair: 'In repair', waiting_parts: 'Waiting for Parts', unrepairable: 'Reject', qc_passed: 'Completed / QC', dispatched: 'Returned to customer',
};
const label = (s: JobStatus) => LABEL[s];
