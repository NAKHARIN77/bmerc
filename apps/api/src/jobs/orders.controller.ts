import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { TrackingService, trackingUrl } from '../tracking/tracking.service.js';
import { LogView } from '../audit/log-view.js';
import { conflict, forbidden, notFound, parse } from '../common/http.js';
import { PageQuery, pageArgs, paged, uuid } from '../common/paging.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { jobScope, orderScope } from '../auth/scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { JobStatus } from '../generated/prisma/enums.js';
import type { TenantTx } from '../prisma/tenant.js';
import { CustomerEmail, ItemBody, assertCanReceive, intakeContext, openOrder, receiveItem } from './intake.js';
import { canDispatch, canReceive } from './permissions.js';
import { ShipmentFields, addressText, carrierTrackUrl, cleanShipment } from './shipping.js';

// Repair orders: what a customer sends in at one time. An order holds one or more items; each item is a job
// that a technician repairs on its own (bench board, QC, QR label). The order is where the office works:
// receive the lot, see how far each item is, bill the customer once and send everything back.

const OrderBody = z.object({
  customerId: z.uuid(),
  siteId: z.uuid(),
  customerEmail: CustomerEmail,
  note: z.string().trim().max(1000).nullable().optional(),
  items: z.array(ItemBody).min(1, 'Add at least one item').max(50, 'At most 50 items in one order'),
});
const NoteBody = z.object({ note: z.string().trim().max(1000).nullable() });
const ReturnBody = z.object({ jobIds: z.array(z.uuid()).max(50).optional(), shipment: ShipmentFields.optional() });
const ORDER_STATES = ['in_progress', 'ready', 'returned'] as const;
type OrderState = (typeof ORDER_STATES)[number];
const OrdersQuery = PageQuery.extend({
  q: z.string().trim().max(100).optional(), // order number, job number, serial or customer name
  siteId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  status: z.enum(ORDER_STATES).optional(),
  unpaid: z.enum(['true']).optional(), // has an invoice that is not fully paid
});
const SummaryQuery = z.object({ siteId: z.uuid().optional(), customerId: z.uuid().optional() });

const ON_BENCH: JobStatus[] = ['todo', 'in_repair', 'waiting_parts'];
const READY: JobStatus[] = ['qc_passed', 'unrepairable'];

/** An order's state comes from its items: still on the bench, all finished and waiting to go back, or all returned. */
export function orderState(statuses: JobStatus[]): OrderState {
  if (statuses.some((s) => ON_BENCH.includes(s))) return 'in_progress';
  return statuses.some((s) => s !== 'dispatched') ? 'ready' : 'returned';
}
const STATE_WHERE: Record<OrderState, Prisma.RepairOrderWhereInput> = {
  in_progress: { jobs: { some: { status: { in: ON_BENCH } } } },
  ready: { jobs: { none: { status: { in: ON_BENCH } }, some: { status: { in: READY } } } },
  returned: { jobs: { every: { status: 'dispatched' } } },
};
const UNPAID: Prisma.RepairOrderWhereInput = { invoices: { some: { status: { in: ['unpaid', 'partial'] } } } };
const liveInvoice = { where: { status: { not: 'void' as const } }, take: 1, select: { id: true, number: true, status: true, currency: true, totalCents: true, paidCents: true } };

@Controller('orders')
@Roles('company_admin', 'site_manager', 'head_technician')
export class OrdersController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly tracking: TrackingService,
  ) {}

  @Get()
  async list(@CurrentUser() me: AuthUser, @Query() query: unknown) {
    const q = parse(OrdersQuery, query);
    const like = q.q ? { contains: q.q, mode: 'insensitive' as const } : null;
    const where: Prisma.RepairOrderWhereInput = {
      AND: [
        orderScope(me),
        q.siteId ? { siteId: q.siteId } : {},
        q.customerId ? { customerId: q.customerId } : {},
        q.status ? STATE_WHERE[q.status] : {},
        q.unpaid ? UNPAID : {},
        like ? { OR: [{ number: like }, { customer: { name: like } }, { jobs: { some: { OR: [{ number: like }, { device: { serialNo: like } }] } } }] } : {},
      ],
    };
    const db = this.db.tenant(me);
    const [rows, total] = await Promise.all([
      db.repairOrder.findMany({
        where,
        select: {
          id: true, number: true, receivedAt: true,
          customer: { select: { id: true, name: true } },
          site: { select: { id: true, name: true } },
          jobs: { select: { status: true, device: { select: { model: true } } }, orderBy: { number: 'asc' } },
          invoices: liveInvoice,
        },
        orderBy: { receivedAt: 'desc' },
        ...pageArgs(q),
      }),
      db.repairOrder.count({ where }),
    ]);
    const seesMoney = me.role !== 'head_technician';
    return paged(
      rows.map(({ jobs, invoices, ...o }) => ({
        ...o,
        status: orderState(jobs.map((j) => j.status)),
        items: jobs.length,
        finished: jobs.filter((j) => !ON_BENCH.includes(j.status)).length,
        models: [...new Set(jobs.map((j) => j.device.model))],
        invoice: seesMoney ? (invoices[0] ?? null) : null,
      })),
      total,
      q,
    );
  }

  /** Order counts for the KPI cards and filter tabs, within what this user may see. */
  @Get('summary')
  async summary(@CurrentUser() me: AuthUser, @Query() query: unknown) {
    const q = parse(SummaryQuery, query);
    const base: Prisma.RepairOrderWhereInput[] = [orderScope(me), q.siteId ? { siteId: q.siteId } : {}, q.customerId ? { customerId: q.customerId } : {}];
    const db = this.db.tenant(me);
    const count = (extra: Prisma.RepairOrderWhereInput) => db.repairOrder.count({ where: { AND: [...base, extra] } });
    const [total, inProgress, ready, unpaid] = await Promise.all([count({}), count(STATE_WHERE.in_progress), count(STATE_WHERE.ready), me.role === 'head_technician' ? 0 : count(UNPAID)]);
    return { total, inProgress, ready, returned: total - inProgress - ready, unpaid };
  }

  /** Includes the customer's contact details, so every view is logged. */
  @LogView('repair_order')
  @Get(':id')
  async get(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    const db = this.db.tenant(me);
    const order = await db.repairOrder.findFirst({
      where: { AND: [{ id: parse(uuid, id) }, orderScope(me)] },
      select: {
        id: true, number: true, note: true, receivedAt: true, createdById: true,
        customer: { select: { id: true, name: true, contactName: true, email: true, phone: true, country: true, addressLine1: true, addressLine2: true, city: true, province: true, postalCode: true } },
        // The sender on printed papers (work order, delivery note): the site's address, under the company's name.
        site: { select: { id: true, name: true, address: true, province: true, country: true, company: { select: { name: true, legalName: true } } } },
        jobs: {
          orderBy: { number: 'asc' },
          select: {
            id: true, number: true, status: true, priority: true, reportedFault: true, accessories: true, unrepairableReason: true, receivedAt: true, qcPassedAt: true, dispatchedAt: true,
            assigneeId: true, siteId: true,
            device: { select: { id: true, kind: true, model: true, serialNo: true, qrCode: true } },
            assignee: { select: { id: true, fullName: true } },
            parts: { select: { id: true, qty: true, part: { select: { name: true, sku: true } } }, orderBy: { id: 'asc' } },
          },
        },
        invoices: { orderBy: { createdAt: 'desc' }, select: { ...liveInvoice.select, lines: { select: { jobId: true, amountCents: true } } } },
        shipments: {
          orderBy: { shippedAt: 'desc' },
          select: { id: true, carrier: true, trackingNo: true, address: true, boxes: true, note: true, shippedAt: true, createdById: true, jobs: { select: { id: true }, orderBy: { number: 'asc' } } },
        },
      },
    });
    if (!order) throw notFound('Order');
    // A head technician sees every item in the order but opens only the ones in their own scope.
    const mine = new Set((await db.job.findMany({ where: { AND: [{ orderId: order.id }, jobScope(me)] }, select: { id: true } })).map((j) => j.id));
    const createdBy = order.createdById
      ? ((await this.db.raw.user.findFirst({ where: { id: order.createdById, companyId: me.companyId! }, select: { fullName: true } }))?.fullName ?? null)
      : null;
    const seesMoney = me.role === 'company_admin' || me.role === 'site_manager';
    const { jobs, invoices, shipments, createdById: _by, ...rest } = order;
    const senderIds = [...new Set(shipments.map((s) => s.createdById).filter((x): x is string => !!x))];
    const senders = new Map(
      senderIds.length ? (await this.db.raw.user.findMany({ where: { id: { in: senderIds }, companyId: me.companyId! }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]) : [],
    );
    const live = invoices.find((i) => i.status !== 'void') ?? null;
    const billed = new Map<string, number>();
    for (const l of live?.lines ?? []) if (l.jobId) billed.set(l.jobId, (billed.get(l.jobId) ?? 0) + l.amountCents);
    const strip = ({ lines: _lines, ...i }: (typeof invoices)[number]) => i;
    return {
      ...rest,
      createdBy,
      status: orderState(jobs.map((j) => j.status)),
      items: jobs.map(({ assigneeId, siteId, ...j }) => ({
        ...j,
        canOpen: mine.has(j.id),
        canReturn: mine.has(j.id) && canDispatch(me, { status: j.status, assigneeId, siteId }),
        // What the current invoice charges for this item, before tax. Null when it is not on the invoice yet.
        billedCents: seesMoney && live ? (billed.get(j.id) ?? null) : null,
      })),
      invoice: seesMoney && live ? strip(live) : null,
      // The customer's tracking page (no login). The same link goes in every email to the customer.
      tracking: { url: trackingUrl(await this.tracking.token(me.companyId!, order.id)), email: order.customer.email },
      // Every time items went back, newest first: how, where to, by whom and which items.
      shipments: shipments.map(({ createdById, jobs: sj, ...s }) => ({
        ...s,
        trackUrl: carrierTrackUrl(s.carrier, s.trackingNo),
        sentBy: createdById ? (senders.get(createdById) ?? null) : null,
        jobIds: sj.map((j) => j.id),
        canEdit: canReceive(me, order.site.id),
      })),
      voidedInvoices: seesMoney ? invoices.filter((i) => i.status === 'void').map(strip) : [],
      can: {
        addItem: canReceive(me, order.site.id) && jobs.some((j) => j.status !== 'dispatched'),
        bill: seesMoney,
        editNote: canReceive(me, order.site.id),
      },
    };
  }

  /** Receive what a customer sent: one order, one job per item. All or nothing. */
  @Post()
  async create(@CurrentUser() me: AuthUser, @Body() body: unknown, @Req() req: Request) {
    const b = parse(OrderBody, body);
    if (!canReceive(me, b.siteId)) throw forbidden('You cannot receive devices at this site');
    const twice = sameSerialTwice(b.items);
    if (twice !== null) throw conflict('DUPLICATE_ITEM', `Serial ${b.items[twice].serialNo} is in this order twice`, { item: twice });
    const ctx = await intakeContext(this.db, me.companyId!);
    const order = await this.db.tenantTx(me, async (tx) => {
      await assertCanReceive(tx, ctx, b);
      const o = await openOrder(tx, me, ctx, b);
      const items: Array<{ id: string; number: string }> = [];
      for (const [i, item] of b.items.entries()) items.push(await receiveItem(tx, this.db, me, ctx, o, item, i));
      return { id: o.id, number: o.number, items };
    });
    await this.audit.log({ companyId: ctx.companyId, actorUserId: me.id, action: 'order.created', entityType: 'repair_order', entityId: order.id, after: { number: order.number, customerId: b.customerId, siteId: b.siteId, note: b.note ?? null, jobs: order.items.map((j) => j.number) }, ip: req.ip });
    this.tracking.notify(me.companyId, 'received', order.items.map((j) => j.id));
    for (const [i, job] of order.items.entries()) {
      await this.audit.log({ companyId: ctx.companyId, actorUserId: me.id, action: 'job.created', entityType: 'job', entityId: job.id, after: { number: job.number, order: order.number, customerId: b.customerId, siteId: b.siteId, ...b.items[i] }, ip: req.ip });
    }
    return order;
  }

  /** One more item for an order that is still open (the customer sent another board, or one was missed at intake). */
  @Post(':id/items')
  async addItem(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const item = parse(ItemBody, body);
    const ctx = await intakeContext(this.db, me.companyId!);
    const out = await this.db.tenantTx(me, async (tx) => {
      const order = await this.lock(tx, me, id);
      if (!canReceive(me, order.siteId)) throw forbidden('You cannot receive devices at this site');
      if (order.jobs.every((j) => j.status === 'dispatched')) throw conflict('ORDER_RETURNED', 'Everything in this order went back to the customer. Open a new order');
      await assertCanReceive(tx, ctx, order, false); // an order already open is not held up by a missing email
      const job = await receiveItem(tx, this.db, me, ctx, order, item);
      return { order, job };
    });
    await this.audit.log({ companyId: ctx.companyId, actorUserId: me.id, action: 'job.created', entityType: 'job', entityId: out.job.id, after: { number: out.job.number, order: out.order.number, customerId: out.order.customerId, siteId: out.order.siteId, ...item }, ip: req.ip });
    this.tracking.notify(me.companyId, 'received', [out.job.id]);
    return out.job;
  }

  @Patch(':id')
  async note(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const { note } = parse(NoteBody, body);
    const out = await this.db.tenantTx(me, async (tx) => {
      const order = await this.lock(tx, me, id);
      if (!canReceive(me, order.siteId)) throw forbidden('You cannot change this order');
      await tx.repairOrder.update({ where: { id: order.id }, data: { note: note || null } });
      return order;
    });
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'order.updated', entityType: 'repair_order', entityId: out.id, before: { note: out.note }, after: { note: note || null }, ip: req.ip });
    return { ok: true };
  }

  /**
   * Send finished items back to the customer in one go: every item that passed QC or cannot be repaired, or
   * only the ones listed. Items still on the bench stay where they are.
   */
  @Post(':id/return')
  async returnItems(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const { jobIds, shipment: ship } = parse(ReturnBody, body ?? {});
    const out = await this.db.tenantTx(me, async (tx) => {
      const order = await this.lock(tx, me, id);
      await tx.$queryRaw`SELECT id FROM jobs WHERE order_id = ${order.id}::uuid FOR UPDATE`;
      const jobs = await tx.job.findMany({
        where: { AND: [{ orderId: order.id }, jobScope(me), { status: { in: READY } }, jobIds ? { id: { in: jobIds } } : {}] },
        select: { id: true, number: true, status: true, assigneeId: true, siteId: true },
        orderBy: { number: 'asc' },
      });
      const ready = jobs.filter((j) => canDispatch(me, j));
      if (jobIds && ready.length !== new Set(jobIds).size) throw conflict('NOT_READY', 'Some of these items are not ready to go back. Reload and try again');
      if (!ready.length) throw conflict('NOTHING_READY', 'No item in this order is ready to go back yet');
      const now = new Date();
      // One shipment for everything sent now, with the address as it is today (it may change later).
      const customer = await tx.customer.findUniqueOrThrow({
        where: { id: order.customerId },
        select: { addressLine1: true, addressLine2: true, city: true, province: true, postalCode: true, country: true },
      });
      const shipment = await tx.shipment.create({
        data: { companyId: me.companyId!, orderId: order.id, ...cleanShipment(ship ?? {}), address: ship?.carrier === 'pickup' ? null : addressText(customer), shippedAt: now, createdById: me.id },
        select: { id: true, carrier: true, trackingNo: true, boxes: true },
      });
      for (const j of ready) {
        await tx.job.update({ where: { id: j.id }, data: { status: 'dispatched', dispatchedAt: now, shipmentId: shipment.id } });
        await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: j.id, fromStatus: j.status, toStatus: 'dispatched', actorId: me.id, note: `Returned with order ${order.number}` } });
      }
      return { order, ready, shipment };
    });
    for (const j of out.ready) {
      await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'job.status_changed', entityType: 'job', entityId: j.id, before: { status: j.status }, after: { status: 'dispatched', note: `order ${out.order.number}` }, ip: req.ip });
    }
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'order.shipped', entityType: 'repair_order', entityId: out.order.id, after: { number: out.order.number, shipmentId: out.shipment.id, carrier: out.shipment.carrier, trackingNo: out.shipment.trackingNo, boxes: out.shipment.boxes, jobs: out.ready.map((j) => j.number) }, ip: req.ip });
    this.tracking.notify(me.companyId, 'update', out.ready.map((j) => j.id));
    return { returned: out.ready.map((j) => j.number), shipmentId: out.shipment.id };
  }

  /** Fill in or correct how a return went: the courier often gives the tracking number after the items left. */
  @Patch(':id/shipments/:shipmentId')
  async editShipment(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('shipmentId') shipmentId: string, @Body() body: unknown, @Req() req: Request) {
    const f = cleanShipment(parse(ShipmentFields, body));
    const out = await this.db.tenantTx(me, async (tx) => {
      const order = await this.lock(tx, me, id);
      if (!canReceive(me, order.siteId)) throw forbidden('You cannot change this order');
      const before = await tx.shipment.findFirst({
        where: { id: parse(uuid, shipmentId), orderId: order.id },
        select: { id: true, carrier: true, trackingNo: true, boxes: true, note: true, jobs: { select: { id: true } } },
      });
      if (!before) throw notFound('Shipment');
      const after = await tx.shipment.update({ where: { id: before.id }, data: f, select: { id: true, carrier: true, trackingNo: true, boxes: true, note: true } });
      return { order, before, after };
    });
    const { jobs: shipped, ...before } = out.before;
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'order.shipment_updated', entityType: 'repair_order', entityId: out.order.id, before, after: out.after, ip: req.ip });
    // A new tracking number is news for the customer: email it, like the "sent back" email.
    if (out.after.trackingNo && out.after.trackingNo !== before.trackingNo) this.tracking.notify(me.companyId, 'update', shipped.map((j) => j.id));
    return { ...out.after, trackUrl: carrierTrackUrl(out.after.carrier, out.after.trackingNo) };
  }

  /** Email the customer the tracking link again, with where each item is now. */
  @Post(':id/tracking/send')
  @HttpCode(200)
  async sendTracking(@CurrentUser() me: AuthUser, @Param('id') id: string, @Req() req: Request) {
    const order = await this.db.tenant(me).repairOrder.findFirst({ where: { AND: [{ id: parse(uuid, id) }, orderScope(me)] }, select: { id: true, number: true, customer: { select: { email: true } } } });
    if (!order) throw notFound('Order');
    if (!order.customer.email) throw conflict('CUSTOMER_EMAIL_REQUIRED', "This customer has no email. Add it on the customer's page first");
    const out = await this.tracking.send(me.companyId!, order.id, 'link');
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'order.tracking_sent', entityType: 'repair_order', entityId: order.id, after: { number: order.number, to: order.customer.email }, ip: req.ip });
    return { sentTo: order.customer.email, delivered: out.sent && out.delivered };
  }

  /**
   * Cancel the tracking link and make a new one, then email it to the customer. The old link shows "not found"
   * from now on. For when the link was forwarded to someone who should not see the order.
   */
  @Post(':id/tracking/renew')
  @HttpCode(200)
  async renewTracking(@CurrentUser() me: AuthUser, @Param('id') id: string, @Req() req: Request) {
    const order = await this.db.tenant(me).repairOrder.findFirst({ where: { AND: [{ id: parse(uuid, id) }, orderScope(me)] }, select: { id: true, number: true, siteId: true, customer: { select: { email: true } } } });
    if (!order) throw notFound('Order');
    if (!canReceive(me, order.siteId)) throw forbidden('You cannot change this order');
    await this.tracking.renew(me.companyId!, order.id);
    const out = order.customer.email ? await this.tracking.send(me.companyId!, order.id, 'link') : null;
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'order.tracking_renewed', entityType: 'repair_order', entityId: order.id, after: { number: order.number, sentTo: order.customer.email }, ip: req.ip });
    return { sentTo: order.customer.email, delivered: !!out && out.sent && out.delivered };
  }

  /** Lock the order row for this transaction and load it within the user's scope (404 if out of scope). */
  private async lock(tx: TenantTx, me: AuthUser, id: string) {
    const orderId = parse(uuid, id);
    await tx.$queryRaw`SELECT id FROM repair_orders WHERE id = ${orderId}::uuid FOR UPDATE`;
    const order = await tx.repairOrder.findFirst({
      where: { AND: [{ id: orderId }, orderScope(me)] },
      select: { id: true, number: true, note: true, customerId: true, siteId: true, jobs: { select: { status: true } } },
    });
    if (!order) throw notFound('Order');
    return order;
  }
}

/** Index of the first item whose kind and serial repeat an earlier one, or null. */
function sameSerialTwice(items: Array<{ kind: string; serialNo: string }>) {
  const seen = new Set<string>();
  for (const [i, it] of items.entries()) {
    const key = `${it.kind}:${it.serialNo.toLowerCase()}`;
    if (seen.has(key)) return i;
    seen.add(key);
  }
  return null;
}
