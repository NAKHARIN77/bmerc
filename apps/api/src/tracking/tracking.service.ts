import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DbService } from '../db/db.service.js';
import { MailService } from '../mail/mail.service.js';
import { forTenant } from '../prisma/tenant.js';
import { notFound } from '../common/http.js';
import { carrierLabel, carrierTrackUrl } from '../jobs/shipping.js';
import type { DeviceKind, JobStatus } from '../generated/prisma/enums.js';

/** Same as DEVICE_KIND_LABEL in @bmerc/shared (the API keeps its own copy, like region.ts). */
const KIND: Record<DeviceKind, string> = { miner: 'Whole miner', hashboard: 'Hashboard', control_board: 'Control board', psu: 'PSU', other: 'Other' };

// Customer tracking (owner's feedback 2026-12-09, item 7). Customers never log in. Each order has one secret link,
// emailed to the customer when the devices come in and again in every later email. The page shows how far each
// item is, in the customer's words, and nothing internal: no technician names, notes, tests, prices or credits.

/** What the customer reads for each status. */
export const CUSTOMER_STAGE: Record<JobStatus, string> = {
  todo: 'Received',
  in_repair: 'Repairing',
  waiting_parts: 'Waiting for parts',
  qc_passed: 'Repaired, ready to send back',
  unrepairable: 'Cannot be repaired',
  dispatched: 'Sent back',
};

/** Statuses worth an email. "Repairing" is not: it would mean an email for almost every move on the board. */
const EMAIL_ON: JobStatus[] = ['waiting_parts', 'qc_passed', 'unrepairable', 'dispatched'];

type Kind = 'received' | 'update';

/** The tracking page address for a token. */
export function trackingUrl(token: string) {
  const base = (process.env.WEB_ORIGIN?.split(',')[0] ?? 'http://localhost:3000').replace(/\/$/, '');
  return `${base}/track/${token}`;
}

/** ", by DHL (tracking 123)" for an item line in an email. Empty when nothing was recorded. */
function via(sh: { carrier: string | null; trackingNo: string | null } | null) {
  if (!sh?.carrier) return '';
  if (sh.carrier === 'pickup') return ' (picked up)';
  return `, by ${carrierLabel(sh.carrier)}${sh.trackingNo ? ` (tracking ${sh.trackingNo})` : ''}`;
}

@Injectable()
export class TrackingService {
  private readonly logger = new Logger('Tracking');

  constructor(
    private readonly db: DbService,
    private readonly mail: MailService,
  ) {}

  /** The order's token, made the first time it is needed. Called only with an order already read under RLS. */
  async token(companyId: string, orderId: string) {
    const found = await this.db.raw.orderTracking.findUnique({ where: { orderId }, select: { token: true, companyId: true } });
    if (found) return found.token;
    const token = randomBytes(24).toString('base64url');
    try {
      const made = await this.db.raw.orderTracking.create({ data: { orderId, companyId, token }, select: { token: true } });
      return made.token;
    } catch (e) {
      // Two requests made the link at the same moment (e.g. the "received" email and Resend): keep the first one.
      if ((e as { code?: string }).code !== 'P2002') throw e;
      return (await this.db.raw.orderTracking.findUniqueOrThrow({ where: { orderId }, select: { token: true } })).token;
    }
  }

  /**
   * A new link for the order; the old one stops working at once (owner's request 2026-12-10). For when the link
   * reached someone it should not, e.g. the customer forwarded the email. Called only with an order read under RLS.
   */
  async renew(companyId: string, orderId: string) {
    const token = randomBytes(24).toString('base64url');
    await this.db.raw.orderTracking.upsert({ where: { orderId }, create: { orderId, companyId, token }, update: { token, createdAt: new Date() }, select: { token: true } });
    return token;
  }

  /**
   * Email the customer after a change, without holding up the request. `received`: new items came in (the first
   * email carries the link). `update`: these jobs changed status; only the statuses in EMAIL_ON send anything.
   * Items of one order changed together go in one email. Call after the change is committed.
   */
  notify(companyId: string | null | undefined, kind: Kind, jobIds: string[]) {
    if (!companyId || !jobIds.length) return;
    void (async () => {
      const jobs = await forTenant(this.db.raw, companyId).job.findMany({ where: { id: { in: jobIds } }, select: { id: true, orderId: true } });
      const byOrder = new Map<string, string[]>();
      for (const j of jobs) byOrder.set(j.orderId, [...(byOrder.get(j.orderId) ?? []), j.id]);
      for (const [orderId, ids] of byOrder) await this.send(companyId, orderId, kind, ids);
    })().catch((e: Error) => this.logger.error(`Tracking email failed: ${e.message}`));
  }

  /** Sends now and says whether an email went out (used by "Send the link again"). */
  async send(companyId: string, orderId: string, kind: Kind | 'link', jobIds: string[] = []) {
    const db = forTenant(this.db.raw, companyId);
    const order = await db.repairOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true, number: true,
        customer: { select: { name: true, contactName: true, email: true } },
        site: { select: { name: true, company: { select: { name: true, billingEmail: true } } } },
        jobs: {
          orderBy: { number: 'asc' },
          select: { id: true, number: true, status: true, unrepairableReason: true, device: { select: { kind: true, model: true, serialNo: true } }, shipment: { select: { carrier: true, trackingNo: true } } },
        },
      },
    });
    if (!order?.customer.email) return { sent: false as const, reason: 'NO_EMAIL' as const };
    const picked = kind === 'link' ? order.jobs : order.jobs.filter((j) => jobIds.includes(j.id) && (kind === 'received' || EMAIL_ON.includes(j.status)));
    if (!picked.length) return { sent: false as const, reason: 'NOTHING' as const };

    const link = trackingUrl(await this.token(companyId, order.id));
    const company = order.site.company.name;
    const n = picked.length;
    const allBack = kind === 'update' && picked.every((j) => j.status === 'dispatched');
    const subject =
      kind === 'received'
        ? `${company}: we received your ${n === 1 ? 'item' : `${n} items`} (order ${order.number})`
        : kind === 'link'
          ? `${company}: follow your repair order ${order.number}`
          : allBack
            ? `${company}: your ${n === 1 ? 'item is' : 'items are'} on the way back (order ${order.number})`
            : `${company}: update on your repair order ${order.number}`;
    const line = (j: (typeof picked)[number]) => {
      const what = `${j.device.model} (${KIND[j.device.kind]}, SN ${j.device.serialNo}), job ${j.number}`;
      const reason = j.status === 'unrepairable' && j.unrepairableReason ? `. Reason: ${j.unrepairableReason}` : '';
      return kind === 'received' ? `- ${what}` : `- ${what}: ${CUSTOMER_STAGE[j.status]}${reason}${j.status === 'dispatched' ? via(j.shipment) : ''}`;
    };
    // Each parcel once, with the carrier's own tracking page.
    const parcels = new Map<string, string>();
    for (const j of picked) {
      const sh = j.shipment;
      if (j.status !== 'dispatched' || !sh?.trackingNo) continue;
      const url = carrierTrackUrl(sh.carrier, sh.trackingNo);
      parcels.set(sh.trackingNo, `${carrierLabel(sh.carrier) ?? 'Tracking number'} ${sh.trackingNo}${url ? `: ${url}` : ''}`);
    }
    const intro =
      kind === 'received'
        ? `We received your ${n === 1 ? 'item' : `${n} items`} for repair under order ${order.number}:`
        : kind === 'link'
          ? `Here is the link to follow your repair order ${order.number}. Where each item is now:`
          : allBack
            ? `We sent back ${n === 1 ? 'this item' : `these ${n} items`} from order ${order.number}:`
            : `There is news on your repair order ${order.number}:`;
    const text = [
      `Hello ${order.customer.contactName || order.customer.name},`,
      '',
      intro,
      '',
      ...picked.map(line),
      '',
      ...(parcels.size ? [parcels.size === 1 ? 'Follow the parcel:' : 'Follow the parcels:', ...parcels.values(), ''] : []),
      'See where every item in this order is, at any time:',
      link,
      '',
      kind === 'received' ? 'We will email you again when there is news. No account or password is needed.' : 'No account or password is needed.',
      '',
      company,
      order.site.name,
      '',
      'This link shows only this order. Please do not share it.',
    ].join('\n');
    const ok = await this.mail.send({ to: order.customer.email, subject, text, replyTo: order.site.company.billingEmail ?? undefined, fromName: company });
    return { sent: true as const, delivered: ok };
  }

  /** The public tracking page. Unknown tokens are a plain 404. */
  async page(token: string) {
    const t = await this.db.raw.orderTracking.findUnique({ where: { token }, select: { orderId: true, companyId: true } });
    if (!t) throw notFound('Tracking link');
    const db = forTenant(this.db.raw, t.companyId);
    const order = await db.repairOrder.findUnique({
      where: { id: t.orderId },
      select: {
        number: true, receivedAt: true,
        customer: { select: { name: true } },
        site: { select: { name: true, address: true, province: true, country: true, company: { select: { name: true, billingEmail: true } } } },
        jobs: {
          orderBy: { number: 'asc' },
          select: {
            id: true, number: true, status: true, unrepairableReason: true, receivedAt: true, qcPassedAt: true, dispatchedAt: true,
            device: { select: { kind: true, model: true, serialNo: true } },
            shipment: { select: { carrier: true, trackingNo: true, shippedAt: true } },
            events: { where: { toStatus: { in: ['in_repair', 'unrepairable'] } }, orderBy: { createdAt: 'asc' }, select: { toStatus: true, createdAt: true } },
          },
        },
      },
    });
    if (!order) throw notFound('Tracking link');
    return {
      company: order.site.company.name,
      contactEmail: order.site.company.billingEmail,
      site: { name: order.site.name, address: order.site.address, province: order.site.province, country: order.site.country },
      customer: order.customer.name,
      number: order.number,
      receivedAt: order.receivedAt,
      items: order.jobs.map((j) => {
        const first = (s: JobStatus) => j.events.find((e) => e.toStatus === s)?.createdAt ?? null;
        const last = (s: JobStatus) => j.events.filter((e) => e.toStatus === s).at(-1)?.createdAt ?? null;
        const rejected = j.status === 'unrepairable' || (j.status === 'dispatched' && !!j.unrepairableReason);
        return {
          number: j.number,
          kind: j.device.kind,
          model: j.device.model,
          serialNo: j.device.serialNo,
          status: j.status,
          stage: CUSTOMER_STAGE[j.status],
          result: rejected ? ('rejected' as const) : j.qcPassedAt ? ('repaired' as const) : null,
          reason: rejected ? j.unrepairableReason : null,
          dates: {
            received: j.receivedAt,
            repairing: first('in_repair'),
            finished: rejected ? last('unrepairable') : j.qcPassedAt,
            returned: j.dispatchedAt,
          },
          // How it went back: carrier, tracking number and the carrier's own tracking page. Null before it is sent.
          shipment:
            j.status === 'dispatched' && j.shipment
              ? { carrier: carrierLabel(j.shipment.carrier), trackingNo: j.shipment.trackingNo, trackUrl: carrierTrackUrl(j.shipment.carrier, j.shipment.trackingNo) }
              : null,
        };
      }),
    };
  }
}
