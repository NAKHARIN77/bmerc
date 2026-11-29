import 'dotenv/config';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/main.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { resetPaypalToken } from '../src/billing/paypal.js';

// PayPal Checkout for plan invoices, against a small fake of PayPal's Orders API (no PayPal account needed).
// The fake keeps orders in memory; a test "approves" one the way the payer would on PayPal's page.
// Relies on the demo seed; changes are put back in afterAll.
const ADMIN = 'admin@siamhash.demo';
const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.MIGRATE_DATABASE_URL }) });

interface FakeOrder {
  id: string;
  status: string;
  purchase_units: Array<{ custom_id: string; amount: { currency_code: string; value: string }; payments?: unknown }>;
}
const orders = new Map<string, FakeOrder>();
let captures = 0;
let seq = 0;

function fakePaypal(): Promise<Server> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const url = req.url ?? '';
      if (url === '/v1/oauth2/token') return send(200, { access_token: 'A21_fake', expires_in: 3600 });
      if (req.headers.authorization !== 'Bearer A21_fake') return send(401, { error: 'invalid_token' });
      if (req.method === 'POST' && url === '/v2/checkout/orders') {
        const body = JSON.parse(raw);
        const id = `5O190127TN${String(++seq).padStart(6, '0')}`;
        orders.set(id, { id, status: 'CREATED', purchase_units: body.purchase_units });
        return send(201, { id, status: 'PAYER_ACTION_REQUIRED', links: [{ rel: 'payer-action', href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}` }] });
      }
      const m = /^\/v2\/checkout\/orders\/([^/]+)(\/capture)?$/.exec(url);
      const o = m ? orders.get(decodeURIComponent(m[1])) : undefined;
      if (!o) return send(404, { name: 'RESOURCE_NOT_FOUND' });
      if (req.method === 'GET') return send(200, o);
      if (o.status !== 'APPROVED') return send(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'ORDER_NOT_APPROVED' }] });
      captures++;
      o.status = 'COMPLETED';
      o.purchase_units[0].payments = { captures: [{ id: `CAP${o.id}`, status: 'COMPLETED', amount: o.purchase_units[0].amount }] };
      return send(201, o);
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

describe('PayPal payments (e2e)', () => {
  let app: INestApplication;
  let fake: Server;
  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  let token = '';
  let companyId = '';
  let invoiceId = '';
  let otherId = '';
  let savedSub: { currentPeriodStart: Date; currentPeriodEnd: Date } | null = null;
  let price = 0;
  let total = '';
  const before = { id: process.env.PAYPAL_CLIENT_ID, secret: process.env.PAYPAL_CLIENT_SECRET, url: process.env.PAYPAL_API_URL };
  const restore = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v));
  const turnOn = () => {
    process.env.PAYPAL_CLIENT_ID = 'fake-client';
    process.env.PAYPAL_CLIENT_SECRET = 'fake-secret';
  };
  const orderIdFrom = (url: string) => new URL(url).searchParams.get('token')!;

  beforeAll(async () => {
    fake = await fakePaypal();
    process.env.PAYPAL_API_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    delete process.env.PAYPAL_CLIENT_ID;
    delete process.env.PAYPAL_CLIENT_SECRET;
    resetPaypalToken();
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    token = (await http().post('/api/v1/auth/login').send({ email: ADMIN, password: 'Demo1234!' }).expect(200)).body.accessToken;

    const admin = await owner.user.findUniqueOrThrow({ where: { email: ADMIN }, select: { companyId: true } });
    companyId = admin.companyId!;
    const sub = await owner.subscription.findUniqueOrThrow({ where: { companyId }, select: { planId: true, currentPeriodStart: true, currentPeriodEnd: true } });
    savedSub = { currentPeriodStart: sub.currentPeriodStart, currentPeriodEnd: sub.currentPeriodEnd };
    // Priced like the plan today (VAT 7%, Thailand), otherwise payment is refused as a stale price.
    price = (await owner.plan.findUniqueOrThrow({ where: { id: sub.planId }, select: { priceCents: true } })).priceCents;
    const tax = Math.round(price * 0.07);
    total = ((price + tax) / 100).toFixed(2);
    const now = new Date();
    // Renewals of the current plan, so paying one does not change the company's plan.
    const make = (n: string) =>
      owner.invoice.create({
        data: {
          companyId, planId: sub.planId, number: `INV-PP-${n}-${Date.now()}`, periodStart: now, periodEnd: new Date(now.getTime() + 30 * 86_400_000),
          amountCents: price, taxRateBps: 700, taxCents: Math.round(price * 0.07), currency: 'USD', dueAt: new Date(now.getTime() + 7 * 86_400_000),
        },
      });
    invoiceId = (await make('A')).id;
    otherId = (await make('B')).id;
  });

  afterAll(async () => {
    await owner.invoice.deleteMany({ where: { id: { in: [invoiceId, otherId] } } }).catch(() => {});
    if (savedSub) await owner.subscription.update({ where: { companyId }, data: savedSub });
    restore('PAYPAL_CLIENT_ID', before.id);
    restore('PAYPAL_CLIENT_SECRET', before.secret);
    restore('PAYPAL_API_URL', before.url);
    resetPaypalToken();
    await owner.$disconnect();
    await app.close();
    fake.close();
  });

  it('says PayPal is off until it is set up', async () => {
    const inv = (await http().get(`/api/v1/billing/invoices/${invoiceId}`).set(auth()).expect(200)).body;
    expect(inv.paypalPayments).toBe(false);
    expect((await http().post(`/api/v1/billing/invoices/${invoiceId}/pay-paypal`).set(auth()).expect(503)).body.code).toBe('PAYPAL_OFF');
  });

  it('creates an order for exactly the invoice total and sends the payer to PayPal', async () => {
    turnOn();
    expect((await http().get('/api/v1/billing/subscription').set(auth()).expect(200)).body.paypalPayments).toBe(true);
    const { url } = (await http().post(`/api/v1/billing/invoices/${invoiceId}/pay-paypal`).set(auth()).expect(201)).body;
    expect(url).toMatch(/^https:\/\/www\.sandbox\.paypal\.com\/checkoutnow\?token=/);
    const o = orders.get(orderIdFrom(url))!;
    expect(o.purchase_units[0]).toMatchObject({ custom_id: invoiceId, amount: { currency_code: 'USD', value: total } });
  });

  it('takes nothing while the payer has not approved', async () => {
    const { url } = (await http().post(`/api/v1/billing/invoices/${invoiceId}/pay-paypal`).set(auth()).expect(201)).body;
    const r = await http().post(`/api/v1/billing/invoices/${invoiceId}/paypal-capture`).set(auth()).send({ orderId: orderIdFrom(url) }).expect(201);
    expect(r.body.status).toBe('not_paid');
    expect((await owner.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe('open');
  });

  it('refuses an order made for another invoice, or for a different amount', async () => {
    const { url } = (await http().post(`/api/v1/billing/invoices/${otherId}/pay-paypal`).set(auth()).expect(201)).body;
    const other = orders.get(orderIdFrom(url))!;
    other.status = 'APPROVED';
    await http().post(`/api/v1/billing/invoices/${invoiceId}/paypal-capture`).set(auth()).send({ orderId: other.id }).expect(404);

    other.purchase_units[0].amount.value = '1.00';
    const r = await http().post(`/api/v1/billing/invoices/${otherId}/paypal-capture`).set(auth()).send({ orderId: other.id }).expect(409);
    expect(r.body.code).toBe('PAYPAL_AMOUNT_MISMATCH');
    expect(await owner.auditLog.count({ where: { entityId: otherId, action: 'billing.paypal_amount_mismatch' } })).toBe(1);
    expect(captures).toBe(0);
    expect((await owner.invoice.findUniqueOrThrow({ where: { id: otherId } })).status).toBe('open');
  });

  it('captures an approved order once and marks the invoice paid', async () => {
    const { url } = (await http().post(`/api/v1/billing/invoices/${invoiceId}/pay-paypal`).set(auth()).expect(201)).body;
    const id = orderIdFrom(url);
    orders.get(id)!.status = 'APPROVED'; // the payer approved on PayPal's page
    expect((await http().post(`/api/v1/billing/invoices/${invoiceId}/paypal-capture`).set(auth()).send({ orderId: id }).expect(201)).body.status).toBe('paid');
    expect((await http().post(`/api/v1/billing/invoices/${invoiceId}/paypal-capture`).set(auth()).send({ orderId: id }).expect(201)).body.status).toBe('paid');
    expect(captures).toBe(1);
    const inv = await owner.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(inv).toMatchObject({ status: 'paid', paymentRef: `PayPal · CAP${id}`, confirmedById: null });
    expect(await owner.auditLog.count({ where: { entityId: invoiceId, action: 'billing.paid_by_paypal' } })).toBe(1);
    await http().post(`/api/v1/billing/invoices/${invoiceId}/pay-paypal`).set(auth()).expect(409); // nothing left to pay
  });

  it('settles when PayPal already captured but BMERC missed it (page closed, retried)', async () => {
    const { url } = (await http().post(`/api/v1/billing/invoices/${otherId}/pay-paypal`).set(auth()).expect(201)).body;
    const o = orders.get(orderIdFrom(url))!;
    o.status = 'COMPLETED';
    o.purchase_units[0].payments = { captures: [{ id: 'CAPEARLIER', status: 'COMPLETED', amount: o.purchase_units[0].amount }] };
    expect((await http().post(`/api/v1/billing/invoices/${otherId}/paypal-capture`).set(auth()).send({ orderId: o.id }).expect(201)).body.status).toBe('paid');
    expect((await owner.invoice.findUniqueOrThrow({ where: { id: otherId } })).paymentRef).toBe('PayPal · CAPEARLIER');
  });
});
