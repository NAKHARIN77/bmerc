import 'dotenv/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/main.js';

// Relies on the demo seed. Read-only checks; tests that change data live with their own cleanup.
const PW = 'Demo1234!';
const ADMIN = 'admin@siamhash.demo';
const TECH = 'tech@siamhash.demo';
const STOCK = 'stock@siamhash.demo';
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.MIGRATE_DATABASE_URL }) });

describe('Company reports (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const tokens: Record<string, string> = {};
  const get = (who: string, path: string) => http().get(`/api/v1${path}`).set({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    for (const email of [ADMIN, TECH, STOCK, 'head@siamhash.demo']) {
      tokens[email] = (await http().post('/api/v1/auth/login').send({ email, password: PW }).expect(200)).body.accessToken;
    }
  });
  afterAll(() => app.close());

  it('returns the completed-jobs chart and CSV', async () => {
    expect((await get(ADMIN, '/reports/completed?period=day').expect(200)).body).toHaveLength(7);
    const csv = await get(ADMIN, '/reports/completed?period=week&format=csv').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Period,Jobs passed QC');
  });

  it('report overview: jobs, turnaround, money, parts and technicians for a date range; money only for admins and managers', async () => {
    const year = new Date().getUTCFullYear();
    const path = `/reports/overview?from=${year}-01-01&to=${year}-12-31&group=month`;
    await get(TECH, path).expect(403);
    await get(STOCK, path).expect(403);
    await get(ADMIN, `/reports/overview?from=${year}-12-31&to=${year}-01-01`).expect(400);
    const r = (await get(ADMIN, path).expect(200)).body;
    expect(r.series).toHaveLength(12);
    expect(r.series.reduce((a: number, x: { received: number }) => a + x.received, 0)).toBe(r.totals.received);
    expect(r.totals.received).toBeGreaterThan(0);
    expect(typeof r.totals.moneyCents).toBe('number');
    const head = (await get('head@siamhash.demo', path).expect(200)).body;
    expect(head.totals.moneyCents).toBeNull(); // a head technician does not see money
    expect(head.series[0].moneyCents).toBeNull();
  });

  it('turnaround, parts usage and jobs by technician', async () => {
    const t = (await get(ADMIN, '/reports/turnaround?period=month').expect(200)).body;
    expect(t.periods).toHaveLength(3);
    expect((await get(ADMIN, '/reports/jobs-by-technician').expect(200)).body.rows).toEqual(expect.any(Array));
    expect((await get(STOCK, '/reports/parts-usage').expect(200)).body.rows).toEqual(expect.any(Array));
  });

  it('is not for technicians; stock keepers only see parts usage', async () => {
    await get(TECH, '/reports/completed').expect(403);
    await get(STOCK, '/reports/turnaround').expect(403);
  });
});

describe('Plan billing: checkout, report a transfer, owner confirms (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const RAYONG = 'admin@rayong.demo';
  const OWNER = 'owner@bmerc.demo';
  let before: { companyId: string; planId: string; status: string; currentPeriodStart: Date; currentPeriodEnd: Date };
  const made: string[] = [];
  const wallets: string[] = [];
  let starter: { id: string };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    // Basic has no monthly fee, so it is not on sale; a second paid plan stands in for "another plan".
    starter = await db.plan.create({ data: { code: `starter-${Date.now()}`, name: 'Starter (test)', priceCents: 4900, maxJobsPerMonth: 100 }, select: { id: true } });
    for (const email of [RAYONG, OWNER, ADMIN]) {
      tokens[email] = (await http().post('/api/v1/auth/login').send({ email, password: PW }).expect(200)).body.accessToken;
    }
    const co = await db.company.findFirstOrThrow({ where: { name: 'Rayong Mining Solutions' }, select: { id: true } });
    before = await db.subscription.findUniqueOrThrow({ where: { companyId: co.id }, select: { companyId: true, planId: true, status: true, currentPeriodStart: true, currentPeriodEnd: true } });
  });

  afterAll(async () => {
    // Clean up even when beforeAll stopped half way (e.g. the API did not start), so no test plan is left behind.
    if (before) await db.subscription.update({ where: { companyId: before.companyId }, data: { planId: before.planId, status: before.status as never, currentPeriodStart: before.currentPeriodStart, currentPeriodEnd: before.currentPeriodEnd } });
    await db.invoiceSlip.deleteMany({ where: { invoiceId: { in: made } } });
    await db.invoice.deleteMany({ where: { id: { in: made } } });
    await db.cryptoWallet.deleteMany({ where: { id: { in: wallets } } });
    if (starter) await db.plan.delete({ where: { id: starter.id } });
    await db.$disconnect();
    await app.close();
  });

  it('choosing another plan voids the earlier unpaid choice, but not one already reported as paid', async () => {
    const sub = (await http().get('/api/v1/billing/subscription').set(as(RAYONG)).expect(200)).body;
    const pro = sub.plans.find((p: { code: string }) => p.code === 'pro');
    // Basic is shown (it is what a company has without Pro) but has no fee, so there is nothing to buy.
    const free = sub.plans.find((p: { code: string }) => p.code === 'basic');
    expect(free.priceCents).toBe(0);
    await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: free.id }).expect(404);
    const basic = { id: starter.id };
    const first = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: basic.id }).expect(201)).body;
    made.push(first.id);
    const second = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: pro.id }).expect(201)).body;
    made.push(second.id);
    expect(second.voided).toHaveLength(1);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('void');

    // An invoice someone has started paying (here: a payment reported earlier) is left alone when switching back to Basic.
    await db.invoice.update({ where: { id: second.id }, data: { paymentRef: 'Bank transfer · KBank 1', slipUploadedAt: new Date() } });
    const third = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: basic.id }).expect(201)).body;
    made.push(third.id);
    expect(third.voided).toEqual([]);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: second.id } })).status).toBe('open');
    await db.invoice.updateMany({ where: { id: { in: [second.id, third.id] } }, data: { status: 'void' } }); // leave the next test a clean start
  });

  it('issues a new invoice at the new price when the owner changed the plan price', async () => {
    const old = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: starter.id }).expect(201)).body;
    made.push(old.id);
    expect((await http().get(`/api/v1/billing/invoices/${old.id}`).set(as(RAYONG)).expect(200)).body.priceChanged).toBe(false);

    await db.plan.update({ where: { id: starter.id }, data: { priceCents: 5900 } });
    const stale = (await http().get(`/api/v1/billing/invoices/${old.id}`).set(as(RAYONG)).expect(200)).body;
    expect(stale).toMatchObject({ amountCents: 4900, priceChanged: true });

    const fresh = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: starter.id }).expect(201)).body;
    made.push(fresh.id);
    expect(fresh.id).not.toBe(old.id);
    const inv = (await http().get(`/api/v1/billing/invoices/${fresh.id}`).set(as(RAYONG)).expect(200)).body;
    expect(inv).toMatchObject({ amountCents: 5900, taxCents: Math.round(5900 * 0.07), priceChanged: false });
    expect((await db.invoice.findUniqueOrThrow({ where: { id: old.id } })).status).toBe('void');
    await db.invoice.update({ where: { id: fresh.id }, data: { status: 'void' } }); // leave the next test a clean start
  });

  it('USDT by hand: the owner sets one wallet, the company attaches its screenshot, the owner checks it', async () => {
    const before = (await http().get('/api/v1/platform/usdt-wallet').set(as(OWNER)).expect(200)).body.wallet;
    // Only the owner sets it, only on a listed network.
    const body = { network: 'TRC20 (Tron)', address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE', note: 'Send only USDT on Tron' };
    await http().put('/api/v1/platform/usdt-wallet').set(as(RAYONG)).send(body).expect(403);
    await http().put('/api/v1/platform/usdt-wallet').set(as(OWNER)).send({ ...body, network: 'Dogechain' }).expect(400);
    await http().put('/api/v1/platform/usdt-wallet').set(as(OWNER)).send({ ...body, address: 'not a wallet!' }).expect(400);
    // Empty address: USDT is not offered.
    await http().put('/api/v1/platform/usdt-wallet').set(as(OWNER)).send({ network: 'TRC20 (Tron)', address: '' }).expect(200);
    expect((await http().get('/api/v1/billing/usdt-wallet').set(as(RAYONG)).expect(200)).body.wallet).toBeNull();
    const old = (await http().put('/api/v1/platform/usdt-wallet').set(as(OWNER)).send({ ...body, address: 'TOldAddressOldAddressOld1234' }).expect(200)).body.wallet;
    wallets.push(old.id);
    const w = (await http().put('/api/v1/platform/usdt-wallet').set(as(OWNER)).send(body).expect(200)).body.wallet;
    wallets.push(w.id);
    expect(w).toMatchObject({ coin: 'USDT', network: 'TRC20 (Tron)', address: body.address, isActive: true });
    expect(w.id).not.toBe(old.id); // a new address is a new row; the old one is kept, switched off
    expect((await http().get('/api/v1/billing/usdt-wallet').set(as(RAYONG)).expect(200)).body.wallet).toMatchObject({ id: w.id });
    const off = old;

    const inv = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: starter.id }).expect(201)).body;
    made.push(inv.id);
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
    const slip = (path: string, extra: object) => http().post(`/api/v1/billing/invoices/${inv.id}/${path}`).set(as(RAYONG)).send({ walletId: w.id, fileName: 'slip.png', data: png.toString('base64'), ...extra });
    // Only real pictures or PDFs, only active wallets, only the company's own invoice.
    expect((await slip('crypto-slip', { data: Buffer.from('<script>alert(1)</script>').toString('base64') }).expect(400)).body.code).toBe('SLIP_TYPE');
    await slip('crypto-slip', { walletId: off.id }).expect(404);
    await http().post(`/api/v1/billing/invoices/${inv.id}/crypto-slip`).set(as(ADMIN)).send({ walletId: w.id, fileName: 'x.png', data: png.toString('base64') }).expect(404);
    const s1 = (await slip('crypto-slip', { txid: 'abc123def456' }).expect(201)).body;
    expect(s1).toMatchObject({ coin: 'USDT', network: 'TRC20 (Tron)', address: body.address, contentType: 'image/png', txid: 'abc123def456' });
    expect((await http().get(`/api/v1/billing/invoices/${inv.id}`).set(as(RAYONG)).expect(200)).body).toMatchObject({ status: 'open', reported: true, paymentRef: 'USDT (TRC20 (Tron)) · TX abc123def456' });

    // The owner opens the slip; the company sees its own; nobody else does.
    const file = await http().get(`/api/v1/platform/invoices/${inv.id}/slip`).set(as(OWNER)).expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    await http().get(`/api/v1/billing/invoices/${inv.id}/slip`).set(as(RAYONG)).expect(200);
    await http().get(`/api/v1/billing/invoices/${inv.id}/slip`).set(as(ADMIN)).expect(404);

    // Not received: the invoice is open again with nothing reported; the slip stays on record.
    await http().post(`/api/v1/platform/invoices/${inv.id}/reject`).set(as(OWNER)).send({ reason: 'No such transaction' }).expect(201);
    expect((await http().get(`/api/v1/billing/invoices/${inv.id}`).set(as(RAYONG)).expect(200)).body).toMatchObject({ status: 'open', reported: false, paymentRef: null });
    expect((await http().get(`/api/v1/platform/invoices/${inv.id}/slips`).set(as(OWNER)).expect(200)).body).toHaveLength(1);
    await db.invoice.update({ where: { id: inv.id }, data: { status: 'void' } }); // leave the next test a clean start
    await db.invoiceSlip.deleteMany({ where: { invoiceId: inv.id } });
    await db.cryptoWallet.deleteMany({ where: { id: { in: wallets } } });
    wallets.length = 0;
    if (before) await db.cryptoWallet.update({ where: { id: before.id }, data: { isActive: true } }); // the owner's own wallet, if one was set
  });

  it('wire transfer by hand: the owner sets the bank, the company attaches its slip, the owner checks it', async () => {
    const before = (await http().get('/api/v1/platform/bank-account').set(as(OWNER)).expect(200)).body.bank;
    const made: string[] = [];
    const body = { accountName: 'Hidden Mines Co., Ltd.', bankName: 'Test Bank', accountNumber: '123-4-56789-0', swift: 'TESTTHBK', bankAddress: 'Chiang Mai', note: 'Sender pays all fees' };
    try {
      await http().put('/api/v1/platform/bank-account').set(as(RAYONG)).send(body).expect(403);
      await http().put('/api/v1/platform/bank-account').set(as(OWNER)).send({ ...body, swift: 'XX' }).expect(400);
      await http().put('/api/v1/platform/bank-account').set(as(OWNER)).send({ ...body, bankName: '' }).expect(400);
      // Empty account number: wire transfer is not offered.
      await http().put('/api/v1/platform/bank-account').set(as(OWNER)).send({ ...body, accountNumber: '', swift: '' }).expect(200);
      expect((await http().get('/api/v1/billing/bank-account').set(as(RAYONG)).expect(200)).body.bank).toBeNull();
      const bank = (await http().put('/api/v1/platform/bank-account').set(as(OWNER)).send(body).expect(200)).body.bank;
      made.push(bank.id);
      expect(bank).toMatchObject({ bankName: 'Test Bank', swift: 'TESTTHBK', isActive: true });
      expect((await http().get('/api/v1/billing/bank-account').set(as(RAYONG)).expect(200)).body.bank).toMatchObject({ id: bank.id });

      const inv = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: starter.id }).expect(201)).body;
      const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
      const slip = (extra: object) => http().post(`/api/v1/billing/invoices/${inv.id}/wire-slip`).set(as(RAYONG)).send({ bankAccountId: bank.id, fileName: 'wire.png', data: png.toString('base64'), ...extra });
      expect((await slip({ data: Buffer.from('hello').toString('base64') }).expect(400)).body.code).toBe('SLIP_TYPE');
      await http().post(`/api/v1/billing/invoices/${inv.id}/wire-slip`).set(as(ADMIN)).send({ bankAccountId: bank.id, fileName: 'x.png', data: png.toString('base64') }).expect(404);
      await slip({ reference: "INV TEST 42" }).expect(201);
      expect((await http().get(`/api/v1/billing/invoices/${inv.id}`).set(as(RAYONG)).expect(200)).body).toMatchObject({ status: 'open', reported: true, paymentRef: "Wire transfer (Test Bank) · Ref INV TEST 42" });
      const pending = (await http().get('/api/v1/platform/invoices?status=open').set(as(OWNER)).expect(200)).body.items;
      expect(pending.find((p: { id: string }) => p.id === inv.id).slipUploadedAt).toBeTruthy();
      await http().post(`/api/v1/platform/invoices/${inv.id}/reject`).set(as(OWNER)).send({}).expect(201);
      await db.invoice.update({ where: { id: inv.id }, data: { status: 'void' } });
      await db.invoiceSlip.deleteMany({ where: { invoiceId: inv.id } });
    } finally {
      await db.bankAccount.deleteMany({ where: { id: { in: made } } });
      if (before) await db.bankAccount.update({ where: { id: before.id }, data: { isActive: true } });
    }
  });

  it('payment channels: several wallets and accounts kept, one of each kind on at a time; slips listed for the owner', async () => {
    const [w0, b0] = await Promise.all([db.cryptoWallet.findMany({ select: { id: true, isActive: true } }), db.bankAccount.findMany({ select: { id: true, isActive: true } })]);
    const made: string[] = [];
    const ch = (method: 'post' | 'patch' | 'delete', path: string, who = OWNER) => http()[method](`/api/v1/platform/payment-channels${path}`).set(as(who));
    try {
      await ch('post', '/usdt', RAYONG).send({ network: 'TRC20 (Tron)', address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' }).expect(403);
      await ch('post', '/usdt').send({ network: 'Dogechain', address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' }).expect(400);
      const a = (await ch('post', '/usdt').send({ network: 'TRC20 (Tron)', address: 'TAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }).expect(201)).body;
      const b = (await ch('post', '/usdt').send({ network: 'BEP20 (BNB Smart Chain)', address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }).expect(201)).body;
      made.push(a.id, b.id);
      // The newest one is on and the earlier one went off; checkout shows the one that is on.
      expect((await http().get('/api/v1/billing/usdt-wallet').set(as(RAYONG)).expect(200)).body.wallet.id).toBe(b.id);
      await ch('post', `/usdt/${a.id}/active`).send({ active: true }).expect(200);
      expect((await http().get('/api/v1/billing/usdt-wallet').set(as(RAYONG)).expect(200)).body.wallet.id).toBe(a.id);
      expect((await ch('delete', `/usdt/${a.id}`).expect(409)).body.code).toBe('CHANNEL_ON');
      await ch('patch', `/usdt/${b.id}`).send({ network: 'BEP20 (BNB Smart Chain)', address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', note: 'BEP20 only' }).expect(200);
      await ch('post', `/usdt/${a.id}/active`).send({ active: false }).expect(200);
      expect((await http().get('/api/v1/billing/usdt-wallet').set(as(RAYONG)).expect(200)).body.wallet).toBeNull();
      await ch('delete', `/usdt/${a.id}`).expect(204);

      const bank = (await ch('post', '/wire').send({ accountName: 'Hidden Mines Co., Ltd.', bankName: 'Channel Bank', accountNumber: '111-2-33333-4', swift: 'CHANTHBK' }).expect(201)).body;
      made.push(bank.id);
      const list = (await http().get('/api/v1/platform/payment-channels').set(as(OWNER)).expect(200)).body;
      expect(list.wallets.find((x: { id: string }) => x.id === b.id)).toMatchObject({ note: 'BEP20 only', isActive: false });
      expect(list.banks.find((x: { id: string }) => x.id === bank.id)).toMatchObject({ isActive: true });
      expect(list.card).toHaveProperty('on');
      expect(JSON.stringify(list)).not.toMatch(/sk_(test|live)/); // the Stripe key never leaves the server

      await http().get('/api/v1/platform/payment-slips').set(as(RAYONG)).expect(403);
      expect((await http().get('/api/v1/platform/payment-slips?limit=5').set(as(OWNER)).expect(200)).body).toHaveProperty('items');
    } finally {
      await db.cryptoWallet.deleteMany({ where: { id: { in: made } } });
      await db.bankAccount.deleteMany({ where: { id: { in: made } } });
      for (const r of w0) await db.cryptoWallet.update({ where: { id: r.id }, data: { isActive: r.isActive } });
      for (const r of b0) await db.bankAccount.update({ where: { id: r.id }, data: { isActive: r.isActive } });
    }
  });

  it('moves the company to the paid plan', async () => {
    const sub = (await http().get('/api/v1/billing/subscription').set(as(RAYONG)).expect(200)).body;
    const pro = sub.plans.find((p: { code: string }) => p.code === 'pro');
    expect(sub.vatBps).toBe(700); // Thailand
    const a = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: pro.id }).expect(201)).body;
    made.push(a.id);
    const again = (await http().post('/api/v1/billing/checkout').set(as(RAYONG)).send({ planId: pro.id }).expect(201)).body;
    expect(again.id).toBe(a.id); // an unpaid invoice is reused
    const inv = (await http().get(`/api/v1/billing/invoices/${a.id}`).set(as(RAYONG)).expect(200)).body;
    expect(inv).toMatchObject({ amountCents: pro.priceCents, taxCents: Math.round(pro.priceCents * 0.07), status: 'open', reported: false });
    await http().get(`/api/v1/billing/invoices/${a.id}`).set(as(ADMIN)).expect(404); // another company's invoice

    // BMERC takes no bank transfers any more: the old "I have sent the payment" route is gone.
    await http().post(`/api/v1/billing/invoices/${a.id}/notify`).set(as(RAYONG)).send({ method: 'bank_transfer', reference: 'KBank 8812' }).expect(404);
    const pending = (await http().get('/api/v1/platform/invoices?status=open').set(as(OWNER)).expect(200)).body.items;
    expect(pending.find((p: { id: string }) => p.id === a.id)).toBeTruthy();

    // A limit exception the owner agreed for the old plan must not follow the company to the new one.
    await db.subscription.update({ where: { companyId: before.companyId }, data: { overrideLimits: { maxJobsPerMonth: 200 } } });
    // The platform owner settles an invoice by hand (e.g. a USDT transfer checked against the wallet).
    await http().post(`/api/v1/platform/invoices/${a.id}/mark-paid`).set(as(OWNER)).send({ paymentRef: 'USDT (TRC20 (Tron)) · TX 9AB12345' }).expect(201);
    const after = await db.subscription.findUniqueOrThrow({ where: { companyId: before.companyId }, select: { planId: true, status: true, overrideLimits: true } });
    expect(after).toEqual({ planId: pro.id, status: 'active', overrideLimits: null });
  });
});
