import { Body, Controller, Get, HttpStatus, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { LogView } from '../audit/log-view.js';
import { ApiError, conflict, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { limitsFor, usageFor } from '../common/limits.js';
import { planVatBps, taxOn } from '../common/region.js';
import { AllowSuspended, CurrentUser, Roles } from '../auth/decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { Prisma } from '../generated/prisma/client.js';
import { cardPaymentsOn, stripe } from './stripe.js';
import { approveUrl, captureOrder, createOrder, getOrder, PaypalError, paypalOn, toValue, type PaypalCapture, type PaypalOrder } from './paypal.js';
import { settleInvoice } from './settle.js';

// Company side of plan billing (prototype Subscription, Checkout, Choose payment method, Receipt).
// Two ways to pay, both confirmed without the platform owner: card through Stripe Checkout when
// STRIPE_SECRET_KEY is set (the Stripe webhook confirms it), and PayPal Checkout when PAYPAL_CLIENT_ID and
// PAYPAL_CLIENT_SECRET are set (captured when the payer comes back). BMERC takes no bank transfers; the owner
// can still mark an invoice paid by hand in Pending payments. Paying an invoice for another plan moves the
// company to it.

const CheckoutBody = z.object({ planId: z.uuid() });
const CaptureBody = z.object({ orderId: z.string().trim().regex(/^[A-Z0-9]{5,40}$/i, 'Not a PayPal order id') });
const DAY = 86_400_000;

const invoiceSelect = {
  id: true, number: true, periodStart: true, periodEnd: true, amountCents: true, taxRateBps: true, taxCents: true, currency: true,
  status: true, dueAt: true, paidAt: true, paymentRef: true, slipUploadedAt: true, createdAt: true,
  plan: { select: { id: true, name: true } },
} as const;
type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>;
const view = (i: InvoiceRow, now = new Date()) => ({ ...i, totalCents: i.amountCents + i.taxCents, overdue: i.status === 'open' && i.dueAt < now, reported: !!i.slipUploadedAt });

@Controller('billing')
@Roles('company_admin')
@AllowSuspended() // a suspended company must still be able to pay
export class BillingController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** Current plan, usage, the plans on offer and the billing details printed on invoices. */
  @Get('subscription')
  async subscription(@CurrentUser() me: AuthUser) {
    const companyId = me.companyId!;
    const [company, plans, limits, usage] = await Promise.all([
      this.db.raw.company.findUniqueOrThrow({
        where: { id: companyId },
        select: {
          name: true, legalName: true, taxId: true, billingEmail: true, billingAddress: true, country: true, status: true,
          subscription: { select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, plan: { select: { id: true, code: true, name: true, priceCents: true } } } },
        },
      }),
      // Basic (no fee) is listed too, so the page shows what a company without a paid plan gets; checkout only sells paid plans.
      this.db.raw.plan.findMany({ where: { isActive: true }, orderBy: { priceCents: 'asc' } }),
      limitsFor(this.db.raw, companyId),
      usageFor(this.db.raw, companyId),
    ]);
    return {
      company,
      vatBps: planVatBps(company.country),
      plans,
      creditWeights: limits.creditWeights, // the weights this company bought
      cardPayments: cardPaymentsOn(),
      paypalPayments: paypalOn(),
      usage: {
        creditsThisMonth: { used: usage.creditsThisMonth, limit: limits.maxJobsPerMonth },
        sites: { used: usage.sites, limit: limits.maxSites },
        users: { used: usage.users, limit: limits.maxUsers },
      },
    };
  }

  @LogView('billing_invoices')
  @Get('invoices')
  async invoices(@CurrentUser() me: AuthUser) {
    const rows = await this.db.raw.invoice.findMany({ where: { companyId: me.companyId! }, orderBy: { createdAt: 'desc' }, select: invoiceSelect });
    return rows.map((i) => view(i));
  }

  /** One invoice, for the payment page and the receipt. */
  @LogView('billing_invoice')
  @Get('invoices/:id')
  async invoice(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    const i = await this.db.raw.invoice.findFirst({ where: { id: parse(uuid, id), companyId: me.companyId! }, select: invoiceSelect });
    if (!i) throw notFound('Invoice');
    const company = await this.db.raw.company.findUniqueOrThrow({ where: { id: me.companyId! }, select: { name: true, legalName: true, taxId: true, billingEmail: true, billingAddress: true } });
    return { ...view(i), company, cardPayments: cardPaymentsOn(), paypalPayments: paypalOn(), priceChanged: await this.priceChanged(i, me.companyId!) };
  }

  /** Pay by card: a Stripe Checkout page for exactly this invoice's total. The webhook marks it paid. */
  @Post('invoices/:id/pay-card')
  async payCard(@CurrentUser() me: AuthUser, @Param('id') id: string, @Req() req: Request) {
    const s = stripe();
    if (!s) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'CARD_PAYMENTS_OFF', 'Card payments are not set up yet. Pay with PayPal');
    const i = await this.db.raw.invoice.findFirst({ where: { id: parse(uuid, id), companyId: me.companyId! }, select: invoiceSelect });
    if (!i) throw notFound('Invoice');
    if (i.status !== 'open') throw conflict('INVOICE_NOT_OPEN', 'This invoice is already settled');
    await this.refuseIfPriceChanged(i, me.companyId!);
    const company = await this.db.raw.company.findUniqueOrThrow({ where: { id: me.companyId! }, select: { billingEmail: true } });
    const site = (process.env.WEB_ORIGIN?.split(',')[0] ?? 'http://localhost:3000').replace(/\/$/, '');
    const back = `${site}/subscription/invoices/${i.id}`;
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const session = await s.checkout.sessions.create({
      mode: 'payment',
      client_reference_id: i.id,
      customer_email: company.billingEmail ?? undefined,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: i.currency.toLowerCase(),
            unit_amount: i.amountCents + i.taxCents,
            product_data: { name: `BMERC ${i.plan?.name ?? 'plan'} · ${i.number}`, description: `${day(i.periodStart)} to ${day(i.periodEnd)}, VAT included` },
          },
        },
      ],
      metadata: { invoiceId: i.id, companyId: me.companyId! },
      payment_intent_data: { description: `BMERC invoice ${i.number}`, metadata: { invoiceId: i.id, companyId: me.companyId! } },
      success_url: `${back}?card=done`,
      cancel_url: back,
    });
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'billing.card_checkout', entityType: 'invoice', entityId: i.id, after: { session: session.id }, ip: req.ip });
    return { url: session.url };
  }

  /** Checkout: an invoice for one month of the chosen plan, VAT by the company's country. Reuses an unpaid one. */
  @Post('checkout')
  async checkout(@CurrentUser() me: AuthUser, @Body() body: unknown, @Req() req: Request) {
    const { planId } = parse(CheckoutBody, body);
    const companyId = me.companyId!;
    const plan = await this.db.raw.plan.findFirst({ where: { id: planId, isActive: true, priceCents: { gt: 0 } } });
    if (!plan) throw notFound('Plan');
    const open = await this.db.raw.invoice.findFirst({
      where: { companyId, planId, status: 'open' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, planId: true, amountCents: true, taxRateBps: true, currency: true, status: true, paymentRef: true, slipUploadedAt: true },
    });
    // Reuse the unpaid invoice unless the price changed since; then issue a new one (the old one is voided below).
    if (open && !(await this.priceChanged(open, companyId))) return { id: open.id };

    const company = await this.db.raw.company.findUniqueOrThrow({ where: { id: companyId }, select: { country: true } });
    const bps = planVatBps(company.country);
    const now = new Date();
    const year = now.getUTCFullYear();
    for (let attempt = 0; attempt < 5; attempt++) {
      // Invoice numbers are unique across the platform: INV-<year>-nnnn.
      // The highest all-digit number; seed numbers such as INV-2026-A4B7 are skipped (sorting the text would put
      // them last and restart the count at 0001, which is taken).
      const [{ max }] = await this.db.raw.$queryRaw<Array<{ max: number | null }>>`
        SELECT max(substring("number" from '^INV-[0-9]{4}-([0-9]+)$')::int) AS max
        FROM "invoices" WHERE "number" LIKE ${`INV-${year}-%`}`;
      const n = (max ?? 0) + 1 + attempt;
      try {
        const inv = await this.db.raw.invoice.create({
          data: {
            companyId, planId, number: `INV-${year}-${String(n).padStart(4, '0')}`,
            periodStart: now, periodEnd: new Date(now.getTime() + 30 * DAY),
            amountCents: plan.priceCents, taxRateBps: bps, taxCents: taxOn(plan.priceCents, bps), currency: plan.currency,
            dueAt: new Date(now.getTime() + 7 * DAY),
          },
          select: { id: true, number: true },
        });
        await this.audit.log({ companyId, actorUserId: me.id, action: 'billing.checkout', entityType: 'invoice', entityId: inv.id, after: { plan: plan.code, number: inv.number }, ip: req.ip });
        const voided = await this.voidEarlierCheckouts(companyId, inv.id, me.id, req.ip);
        return { id: inv.id, voided };
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
    throw conflict('INVOICE_NUMBER', 'Could not number the invoice. Try again');
  }

  /**
   * Choosing another plan replaces an earlier plan choice that was never paid, so the company does not owe both.
   * Only invoices from an earlier checkout are voided, and only while nothing points at a payment: not past due,
   * no transfer reported (slip), no card payment started. Anything else stays for the platform owner to decide.
   */
  /**
   * An unpaid plan invoice whose price no longer matches its plan (the owner changed the price or VAT since it was
   * issued). Nobody may pay it at the old price; checkout issues a fresh one. Invoices someone already started paying
   * (a reported payment) are left as they are.
   */
  private async priceChanged(i: { planId?: string | null; plan?: { id: string } | null; amountCents: number; taxRateBps: number; currency: string; status: string; paymentRef: string | null; slipUploadedAt: Date | null }, companyId: string) {
    const planId = i.planId ?? i.plan?.id;
    if (!planId || i.status !== 'open' || i.paymentRef || i.slipUploadedAt) return false;
    const [plan, company] = await Promise.all([
      this.db.raw.plan.findUnique({ where: { id: planId }, select: { priceCents: true, currency: true } }),
      this.db.raw.company.findUniqueOrThrow({ where: { id: companyId }, select: { country: true } }),
    ]);
    if (!plan) return false;
    return plan.priceCents !== i.amountCents || plan.currency !== i.currency || planVatBps(company.country) !== i.taxRateBps;
  }

  private async refuseIfPriceChanged(i: Parameters<BillingController['priceChanged']>[0], companyId: string) {
    if (await this.priceChanged(i, companyId)) {
      throw conflict('PRICE_CHANGED', 'The plan price has changed since this invoice was issued. Get an updated invoice on this page');
    }
  }

  private async voidEarlierCheckouts(companyId: string, keepId: string, actorId: string, ip?: string) {
    const candidates = await this.db.raw.invoice.findMany({
      where: { companyId, status: 'open', id: { not: keepId }, slipUploadedAt: null, paymentRef: null, dueAt: { gte: new Date() } },
      select: { id: true, number: true },
    });
    if (!candidates.length) return [];
    const ids = candidates.map((c) => c.id);
    const logs = await this.db.raw.auditLog.findMany({
      where: { companyId, entityType: 'invoice', entityId: { in: ids }, action: { in: ['billing.checkout', 'billing.card_checkout', 'billing.paypal_checkout'] } },
      select: { entityId: true, action: true },
    });
    const fromCheckout = new Set(logs.filter((l) => l.action === 'billing.checkout').map((l) => l.entityId));
    const cardStarted = new Set(logs.filter((l) => l.action === 'billing.card_checkout' || l.action === 'billing.paypal_checkout').map((l) => l.entityId));
    const voided: string[] = [];
    for (const c of candidates) {
      if (!fromCheckout.has(c.id) || cardStarted.has(c.id)) continue;
      const done = await this.db.raw.invoice.updateMany({ where: { id: c.id, status: 'open', slipUploadedAt: null }, data: { status: 'void' } });
      if (!done.count) continue;
      voided.push(c.number);
      await this.audit.log({
        companyId, actorUserId: actorId, action: 'billing.invoice_voided', entityType: 'invoice', entityId: c.id,
        before: { status: 'open' }, after: { status: 'void', reason: 'replaced by a new plan choice', keptInvoiceId: keepId }, ip,
      });
    }
    return voided;
  }

  /** Pay with PayPal: a PayPal order for exactly this invoice's total. The payer approves it on PayPal's page. */
  @Post('invoices/:id/pay-paypal')
  async payPaypal(@CurrentUser() me: AuthUser, @Param('id') id: string, @Req() req: Request) {
    if (!paypalOn()) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'PAYPAL_OFF', 'PayPal payments are not set up yet');
    const i = await this.db.raw.invoice.findFirst({ where: { id: parse(uuid, id), companyId: me.companyId! }, select: invoiceSelect });
    if (!i) throw notFound('Invoice');
    if (i.status !== 'open') throw conflict('INVOICE_NOT_OPEN', 'This invoice is already settled');
    await this.refuseIfPriceChanged(i, me.companyId!);
    const site = (process.env.WEB_ORIGIN?.split(',')[0] ?? 'http://localhost:3000').replace(/\/$/, '');
    const back = `${site}/subscription/invoices/${i.id}`;
    let order: PaypalOrder;
    try {
      order = await createOrder({
        invoiceId: i.id,
        description: `BMERC ${i.plan?.name ?? 'plan'} · ${i.number}`,
        currency: i.currency,
        cents: i.amountCents + i.taxCents,
        returnUrl: `${back}?paypal=return`,
        cancelUrl: `${back}?paypal=cancel`,
      });
    } catch (e) {
      throw this.paypalDown(e);
    }
    const url = approveUrl(order);
    if (!url) throw new ApiError(HttpStatus.BAD_GATEWAY, 'PAYPAL_ERROR', 'PayPal did not return a payment page. Try again');
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'billing.paypal_checkout', entityType: 'invoice', entityId: i.id, after: { order: order.id }, ip: req.ip });
    return { url };
  }

  /**
   * Back from PayPal: capture the approved order and settle the invoice. The order must be for this invoice and
   * its exact total. Safe to call again: a paid invoice answers paid, and a captured order is not captured twice.
   */
  @Post('invoices/:id/paypal-capture')
  async capturePaypal(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    if (!paypalOn()) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'PAYPAL_OFF', 'PayPal payments are not set up yet');
    const { orderId } = parse(CaptureBody, body);
    const i = await this.db.raw.invoice.findFirst({
      where: { id: parse(uuid, id), companyId: me.companyId! },
      select: { id: true, status: true, amountCents: true, taxCents: true, currency: true },
    });
    if (!i) throw notFound('Invoice');
    if (i.status === 'paid') return { status: 'paid' };
    if (i.status !== 'open') throw conflict('INVOICE_NOT_OPEN', 'This invoice was cancelled');
    const want = { currency: i.currency.toUpperCase(), value: toValue(i.amountCents + i.taxCents) };
    const mismatch = async (got: unknown) => {
      await this.audit.log({ companyId: me.companyId, action: 'billing.paypal_amount_mismatch', entityType: 'invoice', entityId: i.id, after: { order: orderId, expected: want, got } });
      return conflict('PAYPAL_AMOUNT_MISMATCH', 'The PayPal payment does not match this invoice. Contact BMERC');
    };

    let order: PaypalOrder;
    try {
      order = await getOrder(orderId);
    } catch (e) {
      if (e instanceof PaypalError && e.status === 404) throw notFound('PayPal payment');
      throw this.paypalDown(e);
    }
    const unit = order.purchase_units?.[0];
    if (unit?.custom_id !== i.id) throw notFound('PayPal payment'); // an order for another invoice
    if (unit.amount?.currency_code !== want.currency || unit.amount.value !== want.value) throw await mismatch(unit.amount ?? null);

    if (order.status === 'APPROVED') {
      try {
        order = await captureOrder(order.id);
      } catch (e) {
        // A declined funding source: PayPal wants the payer to choose another way to pay.
        if (e instanceof PaypalError && e.status === 422) {
          throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'PAYPAL_DECLINED', 'PayPal could not take this payment. Try again with another card or account');
        }
        throw this.paypalDown(e);
      }
    }
    if (order.status !== 'COMPLETED') return { status: 'not_paid' }; // not approved yet, or voided: nothing was taken

    const capture: PaypalCapture | undefined = order.purchase_units?.[0]?.payments?.captures?.[0];
    if (!capture || capture.status !== 'COMPLETED') {
      // PENDING: PayPal is still reviewing the payment. The invoice stays open; the owner can confirm it later.
      await this.audit.log({ companyId: me.companyId, action: 'billing.paypal_pending', entityType: 'invoice', entityId: i.id, after: { order: order.id, capture: capture ?? null } });
      return { status: 'pending' };
    }
    if (capture.amount && (capture.amount.currency_code !== want.currency || capture.amount.value !== want.value)) throw await mismatch(capture.amount);

    const done = await settleInvoice(this.db.raw, i.id, { paymentRef: `PayPal · ${capture.id}`, confirmedById: null });
    if (done) {
      await this.audit.log({
        companyId: me.companyId, actorUserId: me.id, action: 'billing.paid_by_paypal', entityType: 'invoice', entityId: i.id,
        after: { order: order.id, capture: capture.id, planId: done.planId, reactivated: done.reactivated }, ip: req.ip,
      });
    }
    return { status: 'paid' };
  }

  private paypalDown(e: unknown) {
    console.error('PayPal request failed', e instanceof PaypalError ? { status: e.status, body: e.body } : e);
    return new ApiError(HttpStatus.BAD_GATEWAY, 'PAYPAL_ERROR', 'PayPal is not answering right now. Try again in a minute');
  }
}
