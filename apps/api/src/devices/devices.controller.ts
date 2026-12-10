import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';
import { LogView } from '../audit/log-view.js';
import { PHOTO_ROLES, shapePhotos } from '../photos/photos.controller.js';
import { partHistory } from './part-history.js';

const SearchQuery = z.object({ serial: z.string().trim().min(2).max(120) });
const HistoryQuery = z.object({ excludeJob: z.uuid().optional() });
const QrCode = z.string().trim().toUpperCase().regex(/^BMERC-[A-Z0-9]{4,16}$/, 'Not a BMERC QR code');

/**
 * Device repair history (design doc section 7, "QR and device history").
 * Any logged-in staff member of the same company can look a device up; other companies get 404 through RLS.
 */
@Controller('devices')
export class DevicesController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** QR label scanned or typed: returns the device id to open its history. */
  @Roles(...COMPANY_ROLES)
  @Get('by-qr/:code')
  async byQr(@CurrentUser() me: AuthUser, @Param('code') code: string) {
    const d = await this.db.tenant(me).device.findFirst({ where: { qrCode: parse(QrCode, code) }, select: { id: true } });
    if (!d) throw notFound('Device with this QR code');
    return d;
  }

  /**
   * Whatever number staff have in hand: the serial of a whole miner or a single board (boards worked on inside a miner
   * too), a job number (TK-…), an order number (RO-…) or the device's QR code (BMERC-…).
   */
  @Roles(...COMPANY_ROLES)
  @Get('search')
  async search(@CurrentUser() me: AuthUser, @Query() query: unknown) {
    const { serial } = parse(SearchQuery, query);
    const db = this.db.tenant(me);
    const like = { contains: serial, mode: 'insensitive' as const };
    const [devices, comps] = await Promise.all([
      db.device.findMany({
        where: {
          OR: [
            { serialNo: like },
            { qrCode: { equals: serial, mode: 'insensitive' } },
            { jobs: { some: { OR: [{ number: like }, { order: { number: like } }] } } },
          ],
        },
        select: deviceSelect,
        take: 20,
      }),
      db.jobComponent.findMany({
        where: { OR: [{ serialNo: like }, { replacementSerialNo: like }] },
        select: { component: true, serialNo: true, replacementSerialNo: true, job: { select: { device: { select: deviceSelect } } } },
        take: 20,
      }),
    ]);
    type Found = (typeof devices)[number];
    const shape = ({ jobs, ...d }: Found, matchedBoard: string | null) => ({ ...d, matchedBoard, jobs: jobs.map(costOf) });
    const out = new Map<string, ReturnType<typeof shape>>();
    for (const d of devices) out.set(d.id, shape(d, null));
    for (const c of comps) {
      const d = c.job.device;
      if (!out.has(d.id)) out.set(d.id, shape(d, `${c.component} (${c.serialNo ?? c.replacementSerialNo})`));
    }
    return [...out.values()];
  }

  /**
   * Scanned label straight to its history in one request (the scan page and the label's link use this, so a phone
   * waits for one round trip instead of two). Logged as a device view, like :id/history.
   */
  @Roles(...COMPANY_ROLES)
  @Get('by-qr/:code/history')
  async historyByQr(@CurrentUser() me: AuthUser, @Param('code') code: string, @Req() req: Request) {
    const d = await this.load(me, { qrCode: parse(QrCode, code) });
    if (!d) throw notFound('Device with this QR code');
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'view.device', entityType: 'device', entityId: d.id, after: { qr: true }, ip: req.ip });
    return d;
  }

  @Roles(...COMPANY_ROLES)
  @LogView('device')
  @Get(':id/history')
  async history(@CurrentUser() me: AuthUser, @Param('id') id: string, @Query() query: unknown) {
    const { excludeJob } = parse(HistoryQuery, query);
    const d = await this.load(me, { id: parse(uuid, id) }, excludeJob);
    if (!d) throw notFound('Device');
    return d;
  }

  /**
   * The device with its jobs (the QR label page reads these) and its full repair history: its own jobs and the
   * jobs on miners it was inside (part-history.ts). `excludeJob`: leave out the job being worked on now.
   */
  private async load(me: AuthUser, where: { id: string } | { qrCode: string }, excludeJob?: string) {
    const d = await this.db.tenant(me).device.findFirst({
      where,
      select: {
        ...deviceSelect,
        hashrateTh: true,
        createdAt: true,
        jobs: {
          orderBy: { receivedAt: 'desc' },
          select: {
            id: true, number: true, status: true, reportedFault: true, workNote: true, unrepairableReason: true,
            receivedAt: true, qcPassedAt: true, dispatchedAt: true,
            site: { select: { name: true } },
            assignee: { select: { fullName: true } },
            components: { select: { id: true, component: true, serialNo: true, replacementSerialNo: true, workDone: true, result: true } },
            parts: { select: { id: true, qty: true, part: { select: { name: true, sku: true } } } },
            photos: { orderBy: { createdAt: 'asc' }, select: { id: true, kind: true, component: true, caption: true, sizeBytes: true, uploadedById: true, createdAt: true } },
          },
        },
      },
    });
    if (!d) return null;
    // Photos of every repair on this device, so the next technician sees what was done; not for stock keepers.
    const seePhotos = (PHOTO_ROLES as readonly string[]).includes(me.role ?? '');
    const db = this.db.tenant(me);
    const jobs = await Promise.all(d.jobs.map(async ({ photos, ...j }) => ({ ...j, photos: seePhotos ? await shapePhotos(db, me, photos, null) : [] })));
    const h = await partHistory(this.db, me, { devices: [d], serials: [d.serialNo], excludeJob });
    return { ...d, jobs, ...h };
  }
}

const deviceSelect = {
  id: true, kind: true, model: true, serialNo: true, qrCode: true,
  customer: { select: { id: true, name: true } },
  // Work orders for the search results table (prototype "Device repair history").
  jobs: {
    orderBy: { receivedAt: 'desc' as const },
    select: {
      id: true, number: true, status: true, receivedAt: true, reportedFault: true,
      parts: { select: { qty: true, part: { select: { name: true } } } },
      // The order's current invoice (a voided one is replaced by a new one) and the lines on it for this job.
      order: {
        select: {
          _count: { select: { jobs: true } },
          invoices: { where: { status: { not: 'void' as const } }, take: 1, select: { totalCents: true, paidCents: true, currency: true, status: true } },
        },
      },
      invoiceLines: { where: { invoice: { status: { not: 'void' as const } } }, select: { amountCents: true } },
    },
  },
} as const;

/**
 * What a job cost the customer. The invoice belongs to the order: when the job is the only item, that is the
 * invoice total; in an order with several items it is the lines for this job, before tax.
 */
function costOf<J extends { order: { _count: { jobs: number }; invoices: Array<{ totalCents: number; paidCents: number; currency: string; status: string }> }; invoiceLines: Array<{ amountCents: number }> }>(job: J) {
  const { order, invoiceLines, ...j } = job;
  const inv = order.invoices[0];
  if (!inv) return { ...j, invoice: null };
  if (order._count.jobs === 1) return { ...j, invoice: inv };
  if (!invoiceLines.length) return { ...j, invoice: null };
  return { ...j, invoice: { ...inv, totalCents: invoiceLines.reduce((a, l) => a + l.amountCents, 0) } };
}
