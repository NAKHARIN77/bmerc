import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/main.js';
import { MailService } from '../src/mail/mail.service.js';
import { Prisma, PrismaClient } from '../src/generated/prisma/client.js';

// Relies on the demo seed. Jobs, devices and stock changes made here are undone in afterAll.
const PW = 'Demo1234!';
const ADMIN = 'admin@siamhash.demo';
const MANAGER = 'manager@siamhash.demo'; // Chonburi only
const TECH = 'tech@siamhash.demo'; // Team Alpha, Bangkok
const STOCK = 'stock@siamhash.demo'; // Bangkok
const OTHER = 'admin@rayong.demo'; // another company
const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.MIGRATE_DATABASE_URL }) });

describe('Repair workflow, stock and device history (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const tokens: Record<string, string> = {};
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const get = (who: string, path: string) => http().get(`/api/v1${path}`).set(auth(who));
  const post = (who: string, path: string, body?: object) => http().post(`/api/v1${path}`).set(auth(who)).send(body);
  const put = (who: string, path: string, body: object) => http().put(`/api/v1${path}`).set(auth(who)).send(body);
  const patch = (who: string, path: string, body: object) => http().patch(`/api/v1${path}`).set(auth(who)).send(body);
  const credits = async () => (await get(ADMIN, '/company/usage').expect(200)).body.creditsThisMonth.used as number;
  let creditsBefore = 0;
  const del = (who: string, path: string) => http().delete(`/api/v1${path}`).set(auth(who));

  const tag = Date.now();
  const jobs: string[] = [];
  const orderOf = async (jobId: string) => (await owner.job.findUniqueOrThrow({ where: { id: jobId }, select: { orderId: true } })).orderId;
  let bangkok: string, customer: string, part: string, stockBefore: number;
  let counter: { companyId: string; key: string; value: number } | null = null;
  let orderCounter: { companyId: string; key: string; value: number } | null = null;
  let chonburi: string, chonburiBefore = 0;
  // Every stock balance at Bangkok before this file ran: chip maps take chips too, and all are put back after.
  let bangkokStock: Array<{ partId: string; qty: number }> = [];
  const started = new Date();
  const qty = async () => (await owner.siteStock.findUnique({ where: { siteId_partId: { siteId: bangkok, partId: part } } }))?.qty ?? 0;
  const receive = (who: string, serialNo: string, extra: object = {}) =>
    post(who, '/jobs', { customerId: customer, siteId: bangkok, kind: 'miner', model: 'Antminer S19 Pro', serialNo, reportedFault: 'No hashrate', ...extra });

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    for (const email of [ADMIN, MANAGER, TECH, STOCK, OTHER, 'head@siamhash.demo']) {
      tokens[email] = (await http().post('/api/v1/auth/login').send({ email, password: PW }).expect(200)).body.accessToken;
    }
    const sites = (await get(ADMIN, '/sites').expect(200)).body as Array<{ id: string; name: string }>;
    bangkok = sites.find((s) => s.name === 'Bangkok Hash Lab 01')!.id;
    customer = (await get(ADMIN, '/customers?limit=1').expect(200)).body.items[0].id;
    const row = (await get(ADMIN, `/stock?siteId=${bangkok}&limit=100`).expect(200)).body.items.find((r: { qty: number }) => r.qty >= 3);
    part = row.part.id;
    stockBefore = row.qty;
    chonburi = sites.find((s) => s.name === 'Chonburi Repair Hub')!.id;
    bangkokStock = await owner.siteStock.findMany({ where: { siteId: bangkok }, select: { partId: true, qty: true } });
    chonburiBefore = (await owner.siteStock.findUnique({ where: { siteId_partId: { siteId: chonburi, partId: part } } }))?.qty ?? 0;
    const companyId = (await owner.site.findUniqueOrThrow({ where: { id: bangkok } })).companyId;
    counter = await owner.counter.findFirst({ where: { companyId, key: `job:${new Date().getFullYear()}` } });
    orderCounter = await owner.counter.findFirst({ where: { companyId, key: `order:${new Date().getFullYear()}` } });
  });

  afterAll(async () => {
    const made = await owner.job.findMany({ where: { id: { in: jobs } }, select: { deviceId: true, orderId: true } });
    const devices = made.map((j) => j.deviceId);
    const orders = [...new Set(made.map((j) => j.orderId))];
    // The stock ledger is append-only (trigger). Lift it only to remove this test's own rows, in one transaction.
    await owner.$transaction(async (tx) => {
      await tx.$executeRaw`ALTER TABLE stock_movements DISABLE TRIGGER stock_movements_append_only`;
      await tx.jobPayment.deleteMany({ where: { invoice: { orderId: { in: orders } } } });
      await tx.jobInvoiceLine.deleteMany({ where: { invoice: { orderId: { in: orders } } } });
      await tx.jobInvoice.deleteMany({ where: { orderId: { in: orders } } });
      await tx.partRequest.deleteMany({ where: { jobId: { in: jobs } } });
      await tx.jobPart.deleteMany({ where: { jobId: { in: jobs } } });
      await tx.jobTest.deleteMany({ where: { jobId: { in: jobs } } });
      await tx.qrPrintLog.deleteMany({ where: { jobId: { in: jobs } } });
      await tx.jobComponent.deleteMany({ where: { jobId: { in: jobs } } });
      await tx.jobEvent.deleteMany({ where: { jobId: { in: jobs } } });
      await tx.stockTransfer.deleteMany({ where: { sentAt: { gte: started }, partId: part } });
      await tx.stockMovement.deleteMany({ where: { OR: [{ jobId: { in: jobs } }, { reason: { contains: String(tag) } }, { reason: { startsWith: 'Transfer' }, createdAt: { gte: started }, partId: part }] } });
      await tx.siteStock.upsert({ where: { siteId_partId: { siteId: chonburi, partId: part } }, update: { qty: chonburiBefore }, create: { companyId: counter!.companyId, siteId: chonburi, partId: part, qty: chonburiBefore } });
      await tx.job.deleteMany({ where: { id: { in: jobs } } });
      await tx.shipment.deleteMany({ where: { orderId: { in: orders } } });
      await tx.repairOrder.deleteMany({ where: { id: { in: orders } } });
      await tx.device.deleteMany({ where: { id: { in: devices } } });
      // Parts recorded inside a miner are devices without a job of their own (their rows in device_parts cascade).
      await tx.device.deleteMany({ where: { OR: [{ serialNo: { startsWith: `ASM-${tag}-` } }, { serialNo: `HBN-${tag}` }] } });
      await tx.siteStock.update({ where: { siteId_partId: { siteId: bangkok, partId: part } }, data: { qty: stockBefore } });
      for (const s of bangkokStock) await tx.siteStock.update({ where: { siteId_partId: { siteId: bangkok, partId: s.partId } }, data: { qty: s.qty } });
      await tx.$executeRaw`ALTER TABLE stock_movements ENABLE TRIGGER stock_movements_append_only`;
      // Give back the job numbers this file used, so the demo keeps numbering in order.
      if (counter) await tx.counter.update({ where: { companyId_key: { companyId: counter.companyId, key: counter.key } }, data: { value: counter.value } });
      if (orderCounter) await tx.counter.update({ where: { companyId_key: { companyId: orderCounter.companyId, key: orderCounter.key } }, data: { value: orderCounter.value } });
    });
    await owner.$disconnect();
    await app.close();
  });

  it('only staff of the site can receive a device; numbers are TK-<year>-nnnn', async () => {
    await receive(TECH, `T-${tag}-x`).expect(403);
    await receive(MANAGER, `T-${tag}-x`).expect(403);
    const r = await receive(ADMIN, `T-${tag}-1`).expect(201);
    jobs.push(r.body.id);
    expect(r.body.number).toMatch(/^TK-\d{4}-\d{4,}$/);
    const again = await receive(ADMIN, `T-${tag}-1`).expect(409);
    expect(again.body.code).toBe('DEVICE_IN_REPAIR');
    // Small letters and spaces around it are the same serial: the device is found, not received twice.
    const lower = await receive(ADMIN, `  t-${tag}-1 `).expect(409);
    expect(lower.body.code).toBe('DEVICE_IN_REPAIR');
  });


  it('follows the board order and records each step', async () => {
    const id = jobs[0];
    expect((await post(ADMIN, `/jobs/${id}/transition`, { to: 'qc_passed' }).expect(409)).body.code).toBe('BAD_TRANSITION');
    expect((await post(ADMIN, `/jobs/${id}/transition`, { to: 'in_repair' }).expect(409)).body.code).toBe('ASSIGNEE_REQUIRED');
    // A technician picks up an unassigned job and becomes its assignee.
    const start = await post(TECH, `/jobs/${id}/transition`, { to: 'in_repair' }).expect(201);
    expect(start.body.assigneeId).toBeTruthy();
    expect((await post(TECH, `/jobs/${id}/transition`, { to: 'waiting_parts' }).expect(409)).body.code).toBe('NOTE_REQUIRED');
    await post(TECH, `/jobs/${id}/transition`, { to: 'waiting_parts', note: 'BM1398 chips' }).expect(201);
    await post(TECH, `/jobs/${id}/transition`, { to: 'in_repair' }).expect(201);
  });

  it('uses parts from site stock, refuses more than is left, and returns them with a reverse movement', async () => {
    const id = jobs[0];
    const left = await qty();
    const over = await post(STOCK, `/jobs/${id}/parts`, { partId: part, qty: left + 1 }).expect(409);
    expect(over.body).toMatchObject({ code: 'STOCK_INSUFFICIENT', details: { available: left } });
    const used = await post(STOCK, `/jobs/${id}/parts`, { partId: part, qty: 1 }).expect(201);
    expect(await qty()).toBe(left - 1);
    await del(STOCK, `/jobs/${id}/parts/${used.body.id}`).expect(204);
    expect(await qty()).toBe(left);
    const moves = await owner.stockMovement.findMany({ where: { jobId: id }, orderBy: { id: 'asc' } });
    expect(moves.map((m) => m.qty)).toEqual([-1, 1]);
  });

  it('technicians ask for parts; the stock keeper approves, rejects, or the technician cancels', async () => {
    const id = jobs[0];
    const left = await qty();
    await post(TECH, `/jobs/${id}/parts`, { partId: part, qty: 1 }).expect(403); // no direct taking any more
    const r1 = (await post(TECH, `/jobs/${id}/part-requests`, { partId: part, qty: 1, note: 'chain 2' }).expect(201)).body;
    expect((await get(ADMIN, `/jobs/${id}`).expect(200)).body.status).toBe('waiting_parts');
    const mine = (await get(TECH, `/part-requests?jobId=${id}`).expect(200)).body;
    expect(mine[0]).toMatchObject({ id: r1.id, status: 'pending', canCancel: true, canDecide: false, inStock: left });
    await post(TECH, `/part-requests/${r1.id}/approve`).expect(403);
    expect((await get(STOCK, '/part-requests/pending-count').expect(200)).body.count).toBeGreaterThanOrEqual(1);
    await post(STOCK, `/part-requests/${r1.id}/approve`).expect(201);
    expect(await qty()).toBe(left - 1);
    const job = (await get(ADMIN, `/jobs/${id}`).expect(200)).body;
    expect(job.status).toBe('in_repair');
    expect(job.parts.some((p: { part: { id: string } }) => p.part.id === part)).toBe(true);
    await post(STOCK, `/part-requests/${r1.id}/approve`).expect(409); // already decided

    const r2 = (await post(TECH, `/jobs/${id}/part-requests`, { partId: part, qty: left + 50 }).expect(201)).body;
    expect((await post(STOCK, `/part-requests/${r2.id}/approve`).expect(409)).body.code).toBe('STOCK_INSUFFICIENT');
    await post(STOCK, `/part-requests/${r2.id}/reject`, { reason: 'x' }).expect(400);
    await post(STOCK, `/part-requests/${r2.id}/reject`, { reason: 'Not enough in stock' }).expect(201);
    expect((await get(ADMIN, `/jobs/${id}`).expect(200)).body.status).toBe('in_repair');

    const r3 = (await post(TECH, `/jobs/${id}/part-requests`, { partId: part, qty: 1 }).expect(201)).body;
    await post(STOCK, `/part-requests/${r3.id}/cancel`).expect(403);
    await post(TECH, `/part-requests/${r3.id}/cancel`).expect(201);
    expect((await get(TECH, `/part-requests?jobId=${id}&status=all`).expect(200)).body.map((r: { status: string }) => r.status).sort()).toEqual(['approved', 'cancelled', 'rejected']);
    expect((await get(ADMIN, `/jobs/${id}`).expect(200)).body.status).toBe('in_repair');

    // Put the approved part back so the next tests start from the same stock.
    const jp = job.parts.find((p: { part: { id: string } }) => p.part.id === part);
    await del(STOCK, `/jobs/${id}/parts/${jp.id}`).expect(204);
    expect(await qty()).toBe(left);
  });

  it('never lets two people take the last parts at once', async () => {
    const id = jobs[0];
    const left = await qty();
    const [a, b] = await Promise.all([post(ADMIN, `/jobs/${id}/parts`, { partId: part, qty: left }), post(STOCK, `/jobs/${id}/parts`, { partId: part, qty: left })]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([201, 409]);
    expect(await qty()).toBe(0);
  });

  it('passes QC with a random QR code; only customer-facing staff return it; closed jobs are locked', async () => {
    const id = jobs[0];
    creditsBefore = await credits();
    // Nobody picks the work type: it comes from what was recorded. Board repair = 5 under the default weights.
    await patch(TECH, `/jobs/${id}/work-type`, { workType: 'inspection' }).expect(404); // the old manual choice is gone
    await put(TECH, `/jobs/${id}/components`, [
      { component: 'Hashboard 2', serialNo: `HB-${tag}`, replacementSerialNo: `HBN-${tag}`, workDone: 'Swapped board', result: 'replaced' },
    ]).expect(200);
    expect((await get(ADMIN, `/jobs/${id}`).expect(200)).body.workEvidence).toEqual({ workType: 'board_repair', reason: 'Hashboard 2 replaced' });
    const qc = await post(TECH, `/jobs/${id}/transition`, { to: 'qc_passed' }).expect(201);
    expect(qc.body.qrCode).toMatch(/^BMERC-[A-Z0-9]{8}$/);
    await post(TECH, `/jobs/${id}/transition`, { to: 'dispatched' }).expect(403);
    await post(ADMIN, `/jobs/${id}/transition`, { to: 'dispatched' }).expect(201);
    await post(ADMIN, `/jobs/${id}/parts`, { partId: part, qty: 1 }).expect(403);
    const job = (await get(ADMIN, `/jobs/${id}`).expect(200)).body;
    expect(job).toMatchObject({ workType: 'board_repair', creditsCharged: 5, workEvidence: null });
    expect(await credits()).toBe(creditsBefore + 5);
    const changes = job.events.filter((e: { fromStatus: string | null; toStatus: string }) => e.fromStatus !== e.toStatus).map((e: { toStatus: string }) => e.toStatus);
    expect(changes).toEqual(['todo', 'in_repair', 'waiting_parts', 'in_repair', 'waiting_parts', 'in_repair', 'waiting_parts', 'in_repair', 'waiting_parts', 'in_repair', 'qc_passed', 'dispatched']);
    expect(job.can).toMatchObject({ assign: false, work: false, dispatch: false, parts: false });

    const dev = (await get(TECH, `/devices/by-qr/${qc.body.qrCode}`).expect(200)).body;
    await get(OTHER, `/devices/by-qr/${qc.body.qrCode}`).expect(404);
    const hits = (await get(STOCK, `/devices/search?serial=HBN-${tag}`).expect(200)).body;
    // The miner (its repair history names the new board) and the new board itself, now a part inside the miner.
    expect(hits.map((h: { id: string }) => h.id)).toContain(dev.id);
    expect(await owner.device.count({ where: { serialNo: `HBN-${tag}`, kind: 'hashboard' } })).toBe(1);
    // The same search takes the job number, the order number or the QR code (small letters too).
    const j = (await get(ADMIN, `/jobs/${id}`).expect(200)).body as { number: string; order: { number: string } };
    for (const q of [j.number, j.order.number, qc.body.qrCode.toLowerCase()]) {
      const found = (await get(TECH, `/devices/search?serial=${encodeURIComponent(q)}`).expect(200)).body as Array<{ id: string }>;
      expect(found.map((h) => h.id)).toContain(dev.id);
    }
    expect((await get(OTHER, `/devices/search?serial=${encodeURIComponent(j.number)}`).expect(200)).body.some((h: { id: string }) => h.id === dev.id)).toBe(false);
    const history = (await get(TECH, `/devices/${dev.id}/history`).expect(200)).body;
    expect(history.jobs[0].components[0].replacementSerialNo).toBe(`HBN-${tag}`);
  });

  it('keeps the QR code when the device comes back', async () => {
    const code = (await owner.device.findFirstOrThrow({ where: { serialNo: `T-${tag}-1` } })).qrCode;
    const r = await receive(ADMIN, `T-${tag}-1`).expect(201);
    jobs.push(r.body.id);
    expect((await get(ADMIN, `/jobs/${r.body.id}`).expect(200)).body.device.qrCode).toBe(code);
    // A scanned label opens the history in one request; another company's staff get 404.
    const h = (await get(TECH, `/devices/by-qr/${code!.toLowerCase()}/history`).expect(200)).body;
    expect(h.qrCode).toBe(code);
    expect(h.jobs.length).toBeGreaterThanOrEqual(2);
    await get(OTHER, `/devices/by-qr/${code}/history`).expect(404);
    await get(TECH, '/devices/by-qr/NOT-A-CODE/history').expect(400);
  });

  it('the same device again within 7 days counts as one job; cannot-repair jobs are free', async () => {
    const again = jobs[1]; // same device as jobs[0], which used 5 credits
    await post(TECH, `/jobs/${again}/transition`, { to: 'in_repair' }).expect(201);
    await post(TECH, `/jobs/${again}/transition`, { to: 'qc_passed' }).expect(201);
    expect((await get(ADMIN, `/jobs/${again}`).expect(200)).body.creditsCharged).toBe(0);

    const r = await receive(ADMIN, `T-${tag}-3`).expect(201);
    jobs.push(r.body.id);
    await post(TECH, `/jobs/${r.body.id}/transition`, { to: 'in_repair' }).expect(201);
    const rejected = await post(TECH, `/jobs/${r.body.id}/transition`, { to: 'unrepairable', reason: 'Board burnt' }).expect(201);
    expect((await get(ADMIN, `/jobs/${r.body.id}`).expect(200)).body.creditsCharged).toBe(0);
    // A rejected device gets a QR code and prints a label, so a scan shows why it was not repaired.
    expect(rejected.body.qrCode).toMatch(/^BMERC-/);
    expect((await post(TECH, `/jobs/${r.body.id}/label/code`, {}).expect(201)).body.qrCode).toBe(rejected.body.qrCode);
    await post(TECH, `/jobs/${r.body.id}/label/printed`, {}).expect(201);
    expect(await credits()).toBe(creditsBefore + 5);
  });

  it('when the credits for the month are used up, no new devices come in', async () => {
    const sub = await owner.subscription.findFirstOrThrow({ where: { companyId: counter!.companyId }, select: { overrideLimits: true } });
    const used = await credits();
    await owner.subscription.update({ where: { companyId: counter!.companyId }, data: { overrideLimits: { maxJobsPerMonth: used } } });
    try {
      const blocked = await receive(ADMIN, `T-${tag}-q`).expect(409);
      expect(blocked.body).toMatchObject({ code: 'QUOTA_CREDITS', details: { limit: used, used } });
    } finally {
      await owner.subscription.update({ where: { companyId: counter!.companyId }, data: { overrideLimits: sub.overrideLimits ?? Prisma.DbNull } });
    }
  });

  it('a bench test passes the job to QC only when every item passes, and label prints are logged', async () => {
    const r = await receive(ADMIN, `T-${tag}-2`).expect(201);
    jobs.push(r.body.id);
    const id = r.body.id;
    const results = { hb1: 'pass', hb2: 'pass', hb3: 'pass', ctrl: 'pass', psu: 'pass', fan: 'pass' };
    await post(ADMIN, `/jobs/${id}/tests`, { testedOn: '2026-11-23', results }).expect(409); // still To Do
    await post(TECH, `/jobs/${id}/transition`, { to: 'in_repair' }).expect(201);
    await post(TECH, `/jobs/${id}/label/printed`, {}).expect(409); // no QC yet
    const fail = await post(TECH, `/jobs/${id}/tests`, { testedOn: '2026-11-23', results: { ...results, hb2: 'fail' } }).expect(201);
    expect(fail.body).toMatchObject({ passed: false, status: 'in_repair', qrCode: null });
    // Parts not in the device (absent) are left out; one not tested still holds it back, and all absent is no pass.
    const notTested = await post(TECH, `/jobs/${id}/tests`, { testedOn: '2026-11-23', results: { ...results, hb1: 'absent', hb3: 'not_tested' } }).expect(201);
    expect(notTested.body).toMatchObject({ passed: false, status: 'in_repair' });
    const none = { hb1: 'absent', hb2: 'absent', hb3: 'absent', ctrl: 'absent', psu: 'absent', fan: 'absent' };
    expect((await post(TECH, `/jobs/${id}/tests`, { testedOn: '2026-11-23', results: none }).expect(201)).body.passed).toBe(false);
    const pass = await post(TECH, `/jobs/${id}/tests`, { testedOn: '2026-11-23', workDone: 'Reflowed hb2', results: { ...results, hb1: 'absent', hb3: 'absent' } }).expect(201);
    expect(pass.body.status).toBe('qc_passed');
    expect(pass.body.qrCode).toMatch(/^BMERC-/);
    await post(TECH, `/jobs/${id}/label/printed`, { copies: 2 }).expect(201);
    // Pressed again: refused unless it is a deliberate reprint.
    const again = await post(TECH, `/jobs/${id}/label/printed`, {}).expect(409);
    expect(again.body.code).toBe('ALREADY_PRINTED');
    await post(TECH, `/jobs/${id}/label/printed`, { reprint: true }).expect(201);
    const job = (await get(TECH, `/jobs/${id}`).expect(200)).body;
    expect(job.qrPrintLogs).toHaveLength(2);
    job.qrPrintLogs.reverse(); // oldest first, so [0] is the first print
    expect(job.tests.map((t: { passed: boolean }) => t.passed)).toEqual([true, false, false, false]);
    expect(job.qrPrintLogs[0]).toMatchObject({ copies: 2, by: expect.any(String) });
  });

  it('customer email and phone show in the list for admins only', async () => {
    const admin = (await get(ADMIN, '/customers?limit=5').expect(200)).body.items;
    expect(admin[0]).toHaveProperty('email');
    expect(admin[0]).toHaveProperty('phone');
    const head = (await get('head@siamhash.demo', '/customers?limit=5').expect(200)).body.items;
    expect(head[0]).not.toHaveProperty('email');
    expect(head[0]).not.toHaveProperty('phone');
  });

  it('shows how many jobs each technician holds, only within what the viewer oversees', async () => {
    const people = (await get(ADMIN, `/jobs/assignees?siteId=${bangkok}`).expect(200)).body;
    expect(people[0]).toMatchObject({ openJobs: expect.any(Number) });
    const all = (await get(ADMIN, '/jobs/technicians').expect(200)).body as Array<{ team: { id: string }; openJobs: number; atQc: number }>;
    expect(all.length).toBeGreaterThan(0);
    const head = (await get('head@siamhash.demo', '/jobs/technicians').expect(200)).body as Array<{ team: { id: string } }>;
    expect(new Set(head.map((t) => t.team.id)).size).toBe(1);
    await get(TECH, '/jobs/technicians').expect(403);
    await get(STOCK, '/jobs/technicians').expect(403);
  });

  it('a site lists the customers who sent devices there, with what they sent', async () => {
    const list = (await get(ADMIN, `/sites/${bangkok}/customers`).expect(200)).body as Array<{ id: string; email: unknown; jobs: Array<{ device: { serialNo: string } }> }>;
    const mine = list.find((c) => c.id === customer)!;
    expect(mine).toHaveProperty('email');
    expect(mine.jobs.some((j) => j.device.serialNo === `T-${tag}-1`)).toBe(true);
    await get(TECH, `/sites/${bangkok}/customers`).expect(403);
    await get(MANAGER, `/sites/${bangkok}/customers`).expect(404); // not one of the manager's sites
  });

  it('bills the customer with tax, records payments and refuses overpayment', async () => {
    const id = jobs[0];
    const order = await orderOf(id);
    const body = { lines: [{ kind: 'labor', description: 'Repair labor', qty: 1, unitPriceCents: 150_000, jobId: id }, { kind: 'other', description: 'Cleaning', qty: 2, unitPriceCents: 25_000 }] };
    await post(TECH, `/orders/${order}/invoice`, body).expect(403);
    const inv = (await post(ADMIN, `/orders/${order}/invoice`, body).expect(201)).body;
    expect(inv.number).toMatch(/^RI-\d{4}-\d{4}$/);
    expect((await post(ADMIN, `/orders/${order}/invoice`, body).expect(409)).body.code).toBe('INVOICE_EXISTS');
    const full = (await get(ADMIN, `/job-invoices/${inv.id}`).expect(200)).body;
    expect(full).toMatchObject({ subtotalCents: 200_000, taxCents: 14_000, totalCents: 214_000, status: 'unpaid', order: { id: order } }); // Siam Hash: 7%
    expect(full.lines.map((l: { jobId: string | null }) => l.jobId)).toEqual([id, null]);
    await post(ADMIN, `/job-invoices/${inv.id}/payments`, { amountCents: 300_000, method: 'cash' }).expect(409);
    expect((await post(ADMIN, `/job-invoices/${inv.id}/payments`, { amountCents: 100_000, method: 'cash' }).expect(201)).body.status).toBe('partial');
    await post(ADMIN, `/job-invoices/${inv.id}/void`, { reason: 'test' }).expect(409); // has a payment
    // Lines can still change after a payment, but never to less than what was paid.
    const less = { lines: [{ kind: 'labor', description: 'Repair labor', qty: 1, unitPriceCents: 50_000 }] };
    expect((await patch(ADMIN, `/job-invoices/${inv.id}`, less).expect(409)).body.code).toBe('BELOW_PAID');
    expect((await patch(ADMIN, `/job-invoices/${inv.id}`, body).expect(200)).body).toMatchObject({ totalCents: 214_000, status: 'partial' });
    expect((await post(ADMIN, `/job-invoices/${inv.id}/payments`, { amountCents: 114_000, method: 'bank_transfer', reference: 'KB 1' }).expect(201)).body.status).toBe('paid');
    expect((await get(ADMIN, `/jobs/${id}`).expect(200)).body.invoice).toMatchObject({ status: 'paid', paidCents: 214_000 });
    expect((await get(TECH, `/jobs/${id}`).expect(200)).body.invoice).toBeNull(); // amounts are for the people who bill
    await get(MANAGER, `/job-invoices/${inv.id}`).expect(404); // not the manager's site
  });

  it('a voided invoice stays on record and the order can be billed again', async () => {
    const id = jobs[1];
    const order = await orderOf(id);
    const body = { lines: [{ kind: 'labor', description: 'Repair labor', qty: 1, unitPriceCents: 10_000 }] };
    const first = (await post(ADMIN, `/orders/${order}/invoice`, body).expect(201)).body;
    await post(ADMIN, `/job-invoices/${first.id}/void`, { reason: 'Wrong price' }).expect(201);
    expect((await get(ADMIN, `/jobs/${id}`).expect(200)).body.invoice).toBeNull();
    const second = (await post(ADMIN, `/orders/${order}/invoice`, body).expect(201)).body;
    expect(second.number).not.toBe(first.number);
    expect((await get(ADMIN, `/jobs/${id}`).expect(200)).body.invoice).toMatchObject({ id: second.id, status: 'unpaid' });
    expect((await get(ADMIN, `/job-invoices/${first.id}`).expect(200)).body.status).toBe('void');
    expect((await post(ADMIN, `/orders/${order}/invoice`, body).expect(409)).body.code).toBe('INVOICE_EXISTS');
    const detail = (await get(ADMIN, `/orders/${order}`).expect(200)).body;
    expect(detail.invoice.id).toBe(second.id);
    expect(detail.voidedInvoices.map((i: { id: string }) => i.id)).toEqual([first.id]);
  });

  it('one order holds several items, is billed once and goes back together', async () => {
    const item = (serialNo: string, extra: object = {}) => ({ kind: 'hashboard', model: 'S19 Pro hashboard', serialNo, reportedFault: 'Dead chain', ...extra });
    const body = { customerId: customer, siteId: bangkok, note: 'Pick up on Friday', items: [item(`ORD-${tag}-1`), item(`ORD-${tag}-2`), item(`ORD-${tag}-3`)] };
    await post(TECH, '/orders', body).expect(403);
    await post(MANAGER, '/orders', body).expect(403); // not the manager's site
    expect((await post(ADMIN, '/orders', { ...body, items: [] }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await post(ADMIN, '/orders', { ...body, items: [item(`ORD-${tag}-1`), item(`ord-${tag}-1`)] }).expect(409)).body).toMatchObject({ code: 'DUPLICATE_ITEM', details: { item: 1 } });
    // One item already in repair stops the whole order: nothing is half received.
    const clash = (await post(ADMIN, '/orders', { ...body, items: [item(`ORD-${tag}-9`), { ...item(`T-${tag}-2`), kind: 'miner' }] }).expect(409)).body;
    expect(clash).toMatchObject({ code: 'DEVICE_IN_REPAIR', details: { item: 1 } });
    expect(await owner.device.count({ where: { serialNo: `ORD-${tag}-9` } })).toBe(0);

    const order = (await post(ADMIN, '/orders', body).expect(201)).body as { id: string; number: string; items: Array<{ id: string; number: string }> };
    jobs.push(...order.items.map((j) => j.id));
    expect(order.number).toMatch(/^RO-\d{4}-\d{4,}$/);
    expect(order.items).toHaveLength(3);
    const [a, b, c] = order.items.map((j) => j.id);
    expect((await get(ADMIN, `/jobs/${a}`).expect(200)).body.order).toEqual({ id: order.id, number: order.number, items: 3 });
    expect((await get(ADMIN, `/orders?q=ORD-${tag}-2`).expect(200)).body.items).toMatchObject([{ id: order.id, items: 3, finished: 0, status: 'in_progress', invoice: null }]);
    await get(TECH, `/orders/${order.id}`).expect(403);
    await get(MANAGER, `/orders/${order.id}`).expect(404);
    await get(OTHER, `/orders/${order.id}`).expect(404);

    // A fourth board turns up later.
    const late = (await post(ADMIN, `/orders/${order.id}/items`, item(`ORD-${tag}-4`)).expect(201)).body;
    jobs.push(late.id);
    expect((await get(ADMIN, `/orders/${order.id}`).expect(200)).body.items).toHaveLength(4);

    // Two finish, one cannot be repaired, one is still on the bench.
    for (const id of [a, b, c]) await post(TECH, `/jobs/${id}/transition`, { to: 'in_repair' }).expect(201);
    await post(TECH, `/jobs/${a}/transition`, { to: 'qc_passed' }).expect(201);
    await post(TECH, `/jobs/${b}/transition`, { to: 'qc_passed' }).expect(201);
    await post(TECH, `/jobs/${c}/transition`, { to: 'unrepairable', reason: 'Burnt' }).expect(201);
    let detail = (await get(ADMIN, `/orders/${order.id}`).expect(200)).body;
    expect(detail).toMatchObject({ status: 'in_progress', note: 'Pick up on Friday', invoice: null, can: { addItem: true, bill: true } });

    // One invoice for the order; each line says which item it is for. A line cannot point outside the order.
    const lines = [{ kind: 'labor', description: 'Hashboard repair', qty: 1, unitPriceCents: 100_000, jobId: a }, { kind: 'labor', description: 'Hashboard repair', qty: 1, unitPriceCents: 100_000, jobId: b }];
    await post(ADMIN, `/orders/${order.id}/invoice`, { lines: [{ ...lines[0], jobId: jobs[0] }] }).expect(403);
    const inv = (await post(ADMIN, `/orders/${order.id}/invoice`, { lines }).expect(201)).body;
    const full = (await get(ADMIN, `/job-invoices/${inv.id}`).expect(200)).body;
    expect(full).toMatchObject({ subtotalCents: 200_000, order: { number: order.number } });
    expect(full.items).toHaveLength(4);
    detail = (await get(ADMIN, `/orders/${order.id}`).expect(200)).body;
    expect(detail.items.map((i: { billedCents: number | null }) => i.billedCents)).toEqual([100_000, 100_000, null, null]);

    // Everything that is finished goes back in one step; the item on the bench stays.
    expect((await post(ADMIN, `/orders/${order.id}/return`, { jobIds: [late.id] }).expect(409)).body.code).toBe('NOT_READY');
    expect((await post(ADMIN, `/orders/${order.id}/return`).expect(201)).body.returned).toHaveLength(3);
    detail = (await get(ADMIN, `/orders/${order.id}`).expect(200)).body;
    expect(detail.items.map((i: { status: string }) => i.status)).toEqual(['dispatched', 'dispatched', 'dispatched', 'todo']);
    expect(detail.status).toBe('in_progress');
    expect((await post(ADMIN, `/orders/${order.id}/return`).expect(409)).body.code).toBe('NOTHING_READY');

    // The last item is finished after the customer paid part: it is added to the same invoice.
    await post(ADMIN, `/job-invoices/${inv.id}/payments`, { amountCents: 214_000, method: 'cash' }).expect(201);
    await post(TECH, `/jobs/${late.id}/transition`, { to: 'in_repair' }).expect(201);
    await post(TECH, `/jobs/${late.id}/transition`, { to: 'qc_passed' }).expect(201);
    expect((await get(ADMIN, `/orders?status=ready&q=${order.number}`).expect(200)).body.items).toHaveLength(1);
    const more = [...lines, { kind: 'labor', description: 'Hashboard repair', qty: 1, unitPriceCents: 100_000, jobId: late.id }];
    expect((await patch(ADMIN, `/job-invoices/${inv.id}`, { lines: more }).expect(200)).body).toMatchObject({ totalCents: 321_000, status: 'partial' });
    expect((await get(ADMIN, `/orders?unpaid=true&q=${order.number}`).expect(200)).body.items).toHaveLength(1);
    await post(ADMIN, `/orders/${order.id}/return`).expect(201);
    expect((await get(ADMIN, `/orders/${order.id}`).expect(200)).body).toMatchObject({ status: 'returned', can: { addItem: false } });
    expect((await post(ADMIN, `/orders/${order.id}/items`, item(`ORD-${tag}-5`)).expect(409)).body.code).toBe('ORDER_RETURNED');
    // Device history shows what each item cost on the shared invoice.
    const found = (await get(ADMIN, `/devices/search?serial=ORD-${tag}-1`).expect(200)).body;
    expect(found[0].jobs[0].invoice).toMatchObject({ totalCents: 100_000, status: 'partial' });
  });

  it('the customer follows the order with an emailed link, no login; a customer needs an email to receive', async () => {
    const mail = app.get(MailService);
    const item = (serialNo: string) => ({ kind: 'hashboard', model: 'S19 Pro hashboard', serialNo, reportedFault: 'Dead chain' });
    // A customer saved before email was required: the order asks for it and saves it on the customer.
    const noMail = await owner.customer.create({ data: { companyId: counter!.companyId, name: `No mail ${tag}` } });
    try {
      expect((await post(ADMIN, '/customers', { name: `New ${tag}` }).expect(400)).body.code).toBe('VALIDATION_FAILED');
      const body = { customerId: noMail.id, siteId: bangkok, items: [item(`TRK-${tag}-1`), item(`TRK-${tag}-2`)] };
      expect((await post(ADMIN, '/orders', body).expect(409)).body.code).toBe('CUSTOMER_EMAIL_REQUIRED');
      const before = mail.sent.length;
      const order = (await post(ADMIN, '/orders', { ...body, customerEmail: `track-${tag}@x.demo` }).expect(201)).body as { id: string; items: Array<{ id: string }> };
      jobs.push(...order.items.map((j) => j.id));
      expect((await owner.customer.findUniqueOrThrow({ where: { id: noMail.id } })).email).toBe(`track-${tag}@x.demo`);

      const detail = (await get(ADMIN, `/orders/${order.id}`).expect(200)).body;
      expect(detail.tracking.email).toBe(`track-${tag}@x.demo`);
      const token = String(detail.tracking.url).split('/track/')[1];
      const until = async (n: number) => {
        for (let i = 0; i < 50 && mail.sent.length < before + n; i++) await new Promise((r) => setTimeout(r, 20));
        return mail.sent.slice(before);
      };
      // One email for the whole lot when it comes in, with the link.
      let sent = await until(1);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ to: `track-${tag}@x.demo` });
      expect(sent[0].text).toContain(`/track/${token}`);

      // Starting the repair sends nothing; waiting for parts, finishing and going back do. Same link every time.
      const [a, b] = order.items.map((j) => j.id);
      for (const id of [a, b]) await post(TECH, `/jobs/${id}/transition`, { to: 'in_repair' }).expect(201);
      await post(TECH, `/jobs/${a}/transition`, { to: 'waiting_parts', note: 'Fan' }).expect(201);
      await post(TECH, `/jobs/${b}/transition`, { to: 'unrepairable', reason: 'Burnt' }).expect(201);
      sent = await until(3);
      expect(sent).toHaveLength(3);
      expect(sent[1].text).toContain('Waiting for parts');
      expect(sent[2].text).toContain('Cannot be repaired. Reason: Burnt');
      expect(sent.every((m) => m.text.includes(`/track/${token}`))).toBe(true);

      // The page needs no login and shows nothing internal (no technician, notes or money).
      const page = (await http().get(`/api/v1/track/${token}`).expect(200)).body;
      expect(page).toMatchObject({ scope: 'customer', customer: `No mail ${tag}` });
      expect(page.orders).toHaveLength(1);
      expect(page.orders[0].items.map((i: { stage: string }) => i.stage)).toEqual(['Waiting for parts', 'Cannot be repaired']);
      expect(page.orders[0].items[1]).toMatchObject({ result: 'rejected', reason: 'Burnt' });
      expect(JSON.stringify(page)).not.toMatch(/assignee|Somsak|workNote|Cents|credits/i);

      // One link per customer (2026-12-16): a second order uses the same link and shows on the same page, newest
      // first, each order on its own (bills stay per order). Another customer's orders never show.
      const second = (await post(ADMIN, '/orders', { customerId: noMail.id, siteId: bangkok, items: [item(`TRK-${tag}-3`)] }).expect(201)).body as { id: string; number: string; items: Array<{ id: string }> };
      jobs.push(second.items[0].id);
      expect(String((await get(ADMIN, `/orders/${second.id}`).expect(200)).body.tracking.url)).toContain(`/track/${token}`);
      expect(String((await get(ADMIN, `/customers/${noMail.id}`).expect(200)).body.trackingUrl)).toContain(`/track/${token}`);
      const both = (await http().get(`/api/v1/track/${token}`).expect(200)).body;
      expect(both.orders.map((o: { number: string }) => o.number)).toEqual([second.number, detail.number]);
      expect(JSON.stringify(both)).not.toContain(`T-${tag}`); // serials of other customers' devices

      // An order sent back more than 90 days ago drops off the page.
      await owner.job.updateMany({ where: { id: { in: [a, b] } }, data: { status: 'dispatched', dispatchedAt: new Date(Date.now() - 91 * 86_400_000) } });
      expect((await http().get(`/api/v1/track/${token}`).expect(200)).body.orders.map((o: { number: string }) => o.number)).toEqual([second.number]);

      // A link for one order, sent before 2026-12-16, still opens that order; a new customer link stops it.
      const legacy = `legacy${tag}`.padEnd(24, 'x');
      await owner.orderTracking.create({ data: { orderId: order.id, companyId: counter!.companyId, token: legacy } });
      expect((await http().get(`/api/v1/track/${legacy}`).expect(200)).body).toMatchObject({ scope: 'order', orders: [{ number: detail.number }] });
      await post(ADMIN, `/orders/${second.id}/tracking/renew`).expect(200);
      await http().get(`/api/v1/track/${legacy}`).expect(404);
      await http().get(`/api/v1/track/${token}`).expect(404);
      await http().get(`/api/v1/track/${'x'.repeat(32)}`).expect(404);
      await http().get('/api/v1/track/short').expect(400);

      // "Email the link again" from the order page.
      await post(TECH, `/orders/${order.id}/tracking/send`).expect(403);
      expect((await post(ADMIN, `/orders/${order.id}/tracking/send`).expect(200)).body.sentTo).toBe(`track-${tag}@x.demo`);
    } finally {
      const mine = await owner.job.findMany({ where: { customerId: noMail.id }, select: { id: true, orderId: true, deviceId: true } });
      await owner.jobEvent.deleteMany({ where: { jobId: { in: mine.map((j) => j.id) } } });
      await owner.job.deleteMany({ where: { id: { in: mine.map((j) => j.id) } } });
      await owner.shipment.deleteMany({ where: { orderId: { in: mine.map((j) => j.orderId) } } });
      await owner.repairOrder.deleteMany({ where: { id: { in: mine.map((j) => j.orderId) } } });
      await owner.device.deleteMany({ where: { id: { in: mine.map((j) => j.deviceId) } } });
      await owner.customer.delete({ where: { id: noMail.id } });
    }
  });

  it('each return is a shipment: carrier, tracking number with the carrier link, address and boxes; the number can come later', async () => {
    const mail = app.get(MailService);
    const item = (serialNo: string) => ({ kind: 'psu', model: 'APW12', serialNo, reportedFault: 'No output' });
    const order = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [item(`SHP-${tag}-1`), item(`SHP-${tag}-2`)] }).expect(201)).body as { id: string; items: Array<{ id: string }> };
    jobs.push(...order.items.map((j) => j.id));
    const [a, b] = order.items.map((j) => j.id);
    for (const id of [a, b]) {
      await post(TECH, `/jobs/${id}/transition`, { to: 'in_repair' }).expect(201);
      await post(TECH, `/jobs/${id}/transition`, { to: 'qc_passed' }).expect(201);
    }
    expect((await post(ADMIN, `/orders/${order.id}/return`, { jobIds: [a], shipment: { carrier: 'dhl', trackingNo: '<script>' } }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await post(ADMIN, `/orders/${order.id}/return`, { jobIds: [a], shipment: { carrier: 'pigeon' } }).expect(400)).body.code).toBe('VALIDATION_FAILED');

    // First parcel with its number; the second goes by FedEx and the number comes later.
    await post(ADMIN, `/orders/${order.id}/return`, { jobIds: [a], shipment: { carrier: 'dhl', trackingNo: '12 3456 7890', boxes: 1 } }).expect(201);
    await post(ADMIN, `/orders/${order.id}/return`, { jobIds: [b], shipment: { carrier: 'fedex', boxes: 2, note: 'Insured' } }).expect(201);
    let detail = (await get(ADMIN, `/orders/${order.id}`).expect(200)).body;
    expect(detail.shipments).toHaveLength(2);
    const [fedex, dhl] = detail.shipments; // newest first
    expect(dhl).toMatchObject({ carrier: 'dhl', trackingNo: '1234567890', boxes: 1, jobIds: [a], trackUrl: expect.stringContaining('dhl.com') });
    expect(dhl.trackUrl).toContain('tracking-id=1234567890');
    expect(dhl.sentBy).toBeTruthy();
    expect(fedex).toMatchObject({ carrier: 'fedex', trackingNo: null, trackUrl: null, boxes: 2, note: 'Insured', jobIds: [b] });

    // Adding the number later emails the customer the carrier link. Other people cannot touch it.
    await patch(TECH, `/orders/${order.id}/shipments/${fedex.id}`, { trackingNo: '7777' }).expect(403);
    await patch(OTHER, `/orders/${order.id}/shipments/${fedex.id}`, { trackingNo: '7777' }).expect(404);
    await patch(ADMIN, `/orders/${order.id}/shipments/${randomUUID()}`, { trackingNo: '7777' }).expect(404);
    const before = mail.sent.length;
    expect((await patch(ADMIN, `/orders/${order.id}/shipments/${fedex.id}`, { trackingNo: '7777 8888' }).expect(200)).body).toMatchObject({ trackingNo: '77778888', trackUrl: expect.stringContaining('fedex.com') });
    for (let i = 0; i < 50 && mail.sent.length === before; i++) await new Promise((r) => setTimeout(r, 20));
    expect(mail.sent.at(-1)!.text).toContain('fedex.com/fedextrack/?trknbr=77778888');

    // The customer's page shows how each item went back.
    detail = (await get(ADMIN, `/orders/${order.id}`).expect(200)).body;
    const token = String(detail.tracking.url).split('/track/')[1];
    const page = (await http().get(`/api/v1/track/${token}`).expect(200)).body;
    expect(page.orders.find((o: { number: string }) => o.number === detail.number).items.map((i: { shipment: { carrier: string; trackingNo: string } }) => [i.shipment.carrier, i.shipment.trackingNo])).toEqual([['DHL', '1234567890'], ['FedEx', '77778888']]);

    // Sent back from the board on its own: still a shipment, to fill in on the order page.
    const solo = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [item(`SHP-${tag}-3`)] }).expect(201)).body as { id: string; items: Array<{ id: string }> };
    jobs.push(solo.items[0].id);
    await post(TECH, `/jobs/${solo.items[0].id}/transition`, { to: 'in_repair' }).expect(201);
    await post(TECH, `/jobs/${solo.items[0].id}/transition`, { to: 'qc_passed' }).expect(201);
    await post(ADMIN, `/jobs/${solo.items[0].id}/transition`, { to: 'dispatched' }).expect(201);
    expect((await get(ADMIN, `/orders/${solo.id}`).expect(200)).body.shipments).toMatchObject([{ carrier: null, trackingNo: null, jobIds: [solo.items[0].id] }]);
  });

  it('a whole miner records the parts inside; a board sent alone later knows the miner it came from', async () => {
    const sn = (s: string) => `ASM-${tag}-${s}`;
    const miner = { kind: 'miner', model: 'Antminer S19j Pro', serialNo: sn('M'), reportedFault: 'Hashboard 2 not detected', parts: { hb1: sn('HB1'), hb2: sn('HB2'), psu: sn('PSU') } };
    expect((await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ ...miner, kind: 'hashboard' }] }).expect(409)).body.code).toBe('PARTS_ONLY_MINER');
    expect((await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ ...miner, parts: { hb1: sn('X'), hb2: sn('x') } }] }).expect(409)).body.code).toBe('PART_TWICE');
    const order = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [miner] }).expect(201)).body as { items: Array<{ id: string }> };
    const job = order.items[0].id;
    jobs.push(job);
    const serials = (a: { slots: Array<{ slot: string; part: { serialNo: string } | null }> }) => Object.fromEntries(a.slots.map((s) => [s.slot, s.part?.serialNo ?? null]));
    expect(serials((await get(ADMIN, `/jobs/${job}/assembly`).expect(200)).body)).toEqual({ hb1: sn('HB1'), hb2: sn('HB2'), hb3: null, ctrl: null, psu: sn('PSU') });

    // The technician on the job swaps hashboard 2, adds the rest and takes the PSU out. Others cannot.
    await post(TECH, `/jobs/${job}/transition`, { to: 'in_repair' }).expect(201);
    await put(OTHER, `/jobs/${job}/assembly`, { hb3: sn('HB3') }).expect(404);
    const out = (await put(TECH, `/jobs/${job}/assembly`, { hb1: sn('HB1'), hb2: sn('HB9'), hb3: sn('HB3'), ctrl: sn('CB'), psu: null }).expect(200)).body;
    expect(out.changes).toEqual([`Hashboard 2: ${sn('HB2')} replaced by ${sn('HB9')}`, `Hashboard 3: ${sn('HB3')}`, `Control board: ${sn('CB')}`, `PSU: ${sn('PSU')} taken out`]);
    const events = (await get(ADMIN, `/jobs/${job}`).expect(200)).body.events as Array<{ note: string | null }>;
    expect(events.some((e) => e.note?.includes('replaced by'))).toBe(true);

    // "Replaced" under Boards worked on is enough: Parts inside follows, nothing typed twice. Then back to HB3.
    await put(TECH, `/jobs/${job}/components`, [{ component: 'Hashboard 3', serialNo: sn('HB3'), replacementSerialNo: sn('HB7'), workDone: 'Swapped', result: 'replaced' }]).expect(200);
    expect(serials((await get(ADMIN, `/jobs/${job}/assembly`).expect(200)).body).hb3).toBe(sn('HB7'));
    await put(TECH, `/jobs/${job}/components`, [{ component: 'Hashboard 3', serialNo: sn('HB7'), replacementSerialNo: sn('HB3'), workDone: null, result: 'replaced' }]).expect(200);
    expect(serials((await get(ADMIN, `/jobs/${job}/assembly`).expect(200)).body).hb3).toBe(sn('HB3'));

    // The old hashboard 2 sent in alone (typed in lower case): the same device, and it knows the miner it was in.
    const alone = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ kind: 'hashboard', model: 'S19j Pro hashboard', serialNo: sn('HB2').toLowerCase(), reportedFault: 'Dead chain' }] }).expect(201)).body;
    jobs.push(alone.items[0].id);
    expect(await owner.device.count({ where: { serialNo: { equals: sn('HB2'), mode: 'insensitive' } } })).toBe(1);
    const h = (await get(ADMIN, `/boards/history?serial=${sn('HB2')}`).expect(200)).body;
    expect(h.fittedIn).toMatchObject([{ minerSerial: sn('M'), slot: 'hb2', to: expect.any(String) }]);
    const m = (await get(ADMIN, `/boards/history?serial=${sn('M')}`).expect(200)).body;
    type Inside = { slot: string; serialNo: string; to: string | null };
    expect(m.parts.filter((p: Inside) => !p.to).map((p: Inside) => [p.slot, p.serialNo])).toEqual([['hb1', sn('HB1')], ['hb2', sn('HB9')], ['hb3', sn('HB3')], ['ctrl', sn('CB')]]);
    // What came out stays on record, with the day it came out.
    expect(m.parts.filter((p: Inside) => p.to).map((p: Inside) => [p.slot, p.serialNo])).toEqual([['hb2', sn('HB2')], ['hb3', sn('HB7')], ['hb3', sn('HB3')], ['psu', sn('PSU')]]);
    expect((await get(OTHER, `/boards/history?serial=${sn('M')}`).expect(200)).body.parts).toEqual([]);
  });

  it('a device sent in again starts with its last chip maps; the customer email comes from the shop; a tracking link can be renewed', async () => {
    const mail = app.get(MailService);
    const item = { kind: 'hashboard', model: 'S19j Pro hashboard', serialNo: `CPY-${tag}`, reportedFault: 'Dead chain' };
    const first = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [item] }).expect(201)).body as { id: string; items: Array<{ id: string }> };
    jobs.push(first.items[0].id);
    await owner.jobChipMap.create({
      data: {
        companyId: counter!.companyId, jobId: first.items[0].id, label: 'Hashboard 1', boardSerialNo: `CPY-${tag}`, taasDesignId: '00000000-0000-4000-8000-000000000001',
        designVersion: 2, designName: 'Test board', layout: { grid: { cols: 1, rows: 1 } }, chipStatus: { '5': 'replaced' }, createdById: (await owner.user.findFirstOrThrow({ where: { email: ADMIN } })).id,
      },
    });
    await owner.job.update({ where: { id: first.items[0].id }, data: { status: 'dispatched', dispatchedAt: new Date() } });

    const again = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [item] }).expect(201)).body as { id: string; items: Array<{ id: string }> };
    jobs.push(again.items[0].id);
    const maps = await owner.jobChipMap.findMany({ where: { jobId: again.items[0].id } });
    expect(maps).toHaveLength(1);
    expect(maps[0]).toMatchObject({ label: 'Hashboard 1', boardSerialNo: `CPY-${tag}`, designVersion: 2, chipStatus: {} });

    // The customer's email shows the shop as the sender.
    const before = mail.sent.length;
    await post(ADMIN, `/orders/${again.id}/tracking/send`).expect(200);
    expect(mail.sent.slice(before).at(-1)!.fromName).toBeTruthy();

    // A new link: the old one stops working and the new one is emailed.
    const old = String((await get(ADMIN, `/orders/${again.id}`).expect(200)).body.tracking.url).split('/track/')[1];
    await post(TECH, `/orders/${again.id}/tracking/renew`).expect(403);
    expect((await post(ADMIN, `/orders/${again.id}/tracking/renew`).expect(200)).body.sentTo).toBeTruthy();
    const fresh = String((await get(ADMIN, `/orders/${again.id}`).expect(200)).body.tracking.url).split('/track/')[1];
    expect(fresh).not.toBe(old);
    await http().get(`/api/v1/track/${old}`).expect(404);
    await http().get(`/api/v1/track/${fresh}`).expect(200);
    expect(mail.sent.at(-1)!.text).toContain(`/track/${fresh}`);
  });

  it('board history: repairs and chips replaced per board serial, with a warning at the company limits', async () => {
    const sn = `BRD-${tag}`;
    const companyId = counter!.companyId;
    const design = '00000000-0000-4000-8000-000000000001';
    // Three earlier repairs of the same board, each with a chip map (written directly: layouts come from TAAS).
    const made: string[] = [];
    for (const chips of [[1, 2, 3], [3, 4], [5]]) {
      const job = (await receive(ADMIN, `${sn}-dev`, { kind: 'hashboard', model: 'S19 hashboard' }).expect(201)).body;
      jobs.push(job.id);
      made.push(job.id);
      await owner.jobChipMap.create({
        data: { companyId, jobId: job.id, label: 'Hashboard 1', boardSerialNo: sn, taasDesignId: design, designVersion: 1, designName: 'Test board', layout: {}, chipStatus: Object.fromEntries(chips.map((c) => [String(c), 'replaced'])), createdById: (await owner.user.findFirstOrThrow({ where: { email: ADMIN } })).id },
      });
      await owner.job.update({ where: { id: job.id }, data: { status: 'dispatched', dispatchedAt: new Date() } });
    }
    const h = (await get(TECH, `/boards/history?serial=${sn.toLowerCase()}`).expect(200)).body;
    expect(h).toMatchObject({ repairs: 3, chipsReplaced: 6, warn: true, limits: { repairs: 3, chips: 30 } });
    // Each repair in full, newest first: dates, site, the chips replaced in it.
    expect(h.history.map((r: { counts: boolean; chipsReplaced: number }) => [r.counts, r.chipsReplaced])).toEqual([[true, 1], [true, 2], [true, 3]]);
    expect(h.history[0]).toMatchObject({ number: expect.any(String), site: 'Bangkok Hash Lab 01', receivedAt: expect.any(String), dispatchedAt: expect.any(String), reportedFault: 'No hashrate' });
    expect(h.history[0].maps).toEqual([expect.objectContaining({ designId: design, replaced: [5], bad: [], suspect: [] })]);
    // The board's later jobs start from its last map (chips blank), on the board's own record.
    const copied = await owner.jobChipMap.findMany({ where: { jobId: made[2] }, orderBy: { createdAt: 'asc' } });
    expect(copied[0]).toMatchObject({ boardSerialNo: `${sn}-DEV`, chipStatus: {}, boardDeviceId: expect.any(String) });
    // Excluding the job being worked on: two earlier repairs, under the limit.
    expect((await get(TECH, `/boards/history?serial=${sn}&excludeJob=${made[2]}`).expect(200)).body).toMatchObject({ repairs: 2, warn: false });
    expect((await get(ADMIN, `/boards/history?serial=NOPE-${tag}`).expect(200)).body).toMatchObject({ repairs: 0, warn: false, history: [] });
    await get(OTHER, `/boards/history?serial=${sn}`).expect(200).expect((r) => expect(r.body.repairs).toBe(0)); // another company sees nothing
    await owner.jobChipMap.deleteMany({ where: { jobId: { in: made } } });
  });

  it('chip maps pick the board from Parts inside; a board sent alone later shows every repair it had inside the miner', async () => {
    const sn = (s: string) => `PH-${tag}-${s}`;
    const design = '00000000-0000-4000-8000-0000000000aa';
    // TAAS is outside: answer its board design request here.
    const taas = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({
        id: design, name: 'Test S19 board', manufacturer: null, asicModel: 'BM1398', chipCount: 3, tempSensorCount: 0, version: 1, updatedAt: new Date().toISOString(), description: null,
        grid: { cols: 3, rows: 1 }, chips: [1, 2, 3].map((n) => ({ num: n, col: n - 1, row: 0 })), tempSensors: [],
      }),
    );
    try {
      // Round 1: a whole miner, the serials of two hashboards typed at intake.
      const order = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ kind: 'miner', model: 'Antminer S19', serialNo: sn('M'), reportedFault: 'Low hashrate', parts: { hb1: sn('B1'), hb2: sn('B2') } }] }).expect(201)).body;
      const job = order.items[0].id as string;
      jobs.push(job);
      await post(TECH, `/jobs/${job}/transition`, { to: 'in_repair' }).expect(201);

      // The technician picks Hashboard 2: no serial typed, it comes from Parts inside.
      const made = (await post(TECH, `/jobs/${job}/chip-maps`, { designId: design, slot: 'hb2' }).expect(201)).body;
      const map = await owner.jobChipMap.findUniqueOrThrow({ where: { id: made.id } });
      expect(map).toMatchObject({ label: 'Hashboard 2', slot: 'hb2', boardSerialNo: sn('B2'), boardDeviceId: expect.any(String) });
      expect((await post(TECH, `/jobs/${job}/chip-maps`, { designId: design, slot: 'hb2' }).expect(409)).body.code).toBe('CHIP_MAP_TWICE');
      expect((await post(TECH, `/jobs/${job}/chip-maps`, { designId: design, slot: 'hb1', boardSerialNo: sn('OTHER') }).expect(409)).body.code).toBe('SLOT_SERIAL_MISMATCH');
      // A slot with no serial yet: typed once, and saved to Parts inside too.
      await post(TECH, `/jobs/${job}/chip-maps`, { designId: design, slot: 'hb3', boardSerialNo: sn('B3') }).expect(201);
      const slots = (await get(TECH, `/jobs/${job}/assembly`).expect(200)).body.slots as Array<{ slot: string; part: { serialNo: string } | null }>;
      expect(slots.find((s) => s.slot === 'hb3')?.part?.serialNo).toBe(sn('B3'));

      await put(TECH, `/jobs/${job}/chip-maps/${map.id}`, { chipStatus: { '1': 'replaced', '2': 'bad' }, note: 'Reballed chip 1' }).expect(200);
      expect((await put(TECH, `/jobs/${job}/chip-maps/${map.id}`, { boardSerialNo: sn('X') }).expect(409)).body.code).toBe('BOARD_FIXED');
      await owner.job.update({ where: { id: job }, data: { status: 'dispatched', dispatchedAt: new Date() } });

      // Round 2: Hashboard 2 sent in alone. Its job starts with its last chip map, on its own record.
      const alone = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ kind: 'hashboard', model: 'S19 hashboard', serialNo: sn('B2').toLowerCase(), reportedFault: 'Chain 2 missing' }] }).expect(201)).body;
      const job2 = alone.items[0].id as string;
      jobs.push(job2);
      const detail = (await get(TECH, `/jobs/${job2}`).expect(200)).body;
      expect(detail.chipMaps).toMatchObject([{ boardDeviceId: map.boardDeviceId, boardSerialNo: sn('B2'), slot: null, chipStatus: {}, chipPart: { name: expect.stringContaining('BM1398') } }]);
      expect(detail.parts).toEqual([]); // a copied map starts blank: nothing taken yet

      // Its history, as the technician sees it on the job: the repair inside the miner, in full.
      const h = (await get(TECH, `/devices/${detail.device.id}/history?excludeJob=${job2}`).expect(200)).body;
      expect(h).toMatchObject({ repairs: 1, chipsReplaced: 1, fittedIn: [{ minerSerial: sn('M'), slot: 'hb2', to: null }] });
      expect(h.history).toHaveLength(1);
      expect(h.history[0]).toMatchObject({
        jobId: job, role: 'worked_on', counts: true, slot: 'hb2', device: { serialNo: sn('M') }, reportedFault: 'Low hashrate', receivedAt: expect.any(String), dispatchedAt: expect.any(String),
        maps: [{ label: 'Hashboard 2', replaced: [1], bad: [2], suspect: [], note: 'Reballed chip 1' }],
      });
      expect(h.history[0].events.some((e: { toStatus: string; by: string | null }) => e.toStatus === 'in_repair' && e.by)).toBe(true);
      // By serial, from any page: both jobs of the board, the newest first.
      const bySerial = (await get(ADMIN, `/boards/history?serial=${sn('B2')}`).expect(200)).body;
      expect(bySerial.history.map((r: { jobId: string; role: string }) => [r.jobId, r.role])).toEqual([[job2, 'sent_in'], [job, 'worked_on']]);
      // Hashboard 1 was inside but nobody worked on it: listed, not counted.
      expect((await get(ADMIN, `/boards/history?serial=${sn('B1')}`).expect(200)).body).toMatchObject({ repairs: 0, history: [{ jobId: job, role: 'present', counts: false }] });
      // Another company sees none of it.
      expect((await get(OTHER, `/boards/history?serial=${sn('B2')}`).expect(200)).body).toMatchObject({ repairs: 0, history: [] });
    } finally {
      taas.mockRestore();
    }
  });

  it('chips replaced on a chip map come out of stock at once, and go back when cleared', async () => {
    const design = '00000000-0000-4000-8000-0000000000bb';
    let asic = 'BM1398';
    const taas = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({
        id: design, name: 'Test board', manufacturer: null, asicModel: asic, chipCount: 4, tempSensorCount: 0, version: 1, updatedAt: new Date().toISOString(), description: null,
        grid: { cols: 4, rows: 1 }, chips: [1, 2, 3, 4].map((n) => ({ num: n, col: n - 1, row: 0 })), tempSensors: [],
      }),
    );
    try {
      const companyId = (await owner.site.findUniqueOrThrow({ where: { id: bangkok } })).companyId;
      const chip = await owner.part.findFirstOrThrow({ where: { companyId, sku: 'CHIP-BM1398' } });
      const fan = await owner.part.findFirstOrThrow({ where: { companyId, isActive: true, NOT: [{ category: { contains: 'chip', mode: 'insensitive' } }, { name: { contains: 'chip', mode: 'insensitive' } }, { name: { contains: 'BM1' } }] } });
      const left = async () => (await owner.siteStock.findUniqueOrThrow({ where: { siteId_partId: { siteId: bangkok, partId: chip.id } } })).qty;
      const setLeft = (n: number) => owner.siteStock.update({ where: { siteId_partId: { siteId: bangkok, partId: chip.id } }, data: { qty: n } });
      await setLeft(5);

      const order = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ kind: 'hashboard', model: 'S19 hashboard', serialNo: `CHS-${tag}`, reportedFault: 'Chain missing' }] }).expect(201)).body;
      const job = order.items[0].id as string;
      jobs.push(job);
      await post(TECH, `/jobs/${job}/transition`, { to: 'in_repair' }).expect(201);
      const { id: mapId } = (await post(TECH, `/jobs/${job}/chip-maps`, { designId: design }).expect(201)).body;
      const detail = async () => (await get(TECH, `/jobs/${job}`).expect(200)).body;
      // The spare chip is matched from the board's ASIC model; the technician sees how many are left here.
      expect((await detail()).chipMaps[0].chipPart).toMatchObject({ id: chip.id });
      expect((await get(TECH, `/jobs/${job}/chip-parts`).expect(200)).body).toContainEqual(expect.objectContaining({ id: chip.id, left: 5 }));
      const chipRows = async () => ((await detail()).parts as Array<{ id: string; qty: number; part: { id: string }; chipMap: { label: string } | null }>).filter((p) => p.chipMap);

      // Marked replaced and saved: taken from stock, no part request.
      expect((await put(TECH, `/jobs/${job}/chip-maps/${mapId}`, { chipStatus: { '1': 'replaced', '2': 'replaced', '4': 'bad' } }).expect(200)).body.stock).toEqual(['Hash chip BM1398: 2 taken from stock (3 left)']);
      expect(await left()).toBe(3);
      expect(await chipRows()).toMatchObject([{ qty: 2, part: { id: chip.id }, chipMap: { label: 'Hashboard' } }]);
      await put(TECH, `/jobs/${job}/chip-maps/${mapId}`, { chipStatus: { '1': 'replaced', '2': 'replaced', '3': 'replaced' } }).expect(200);
      expect(await left()).toBe(2);
      expect(await chipRows()).toMatchObject([{ qty: 3 }]); // still one line on the job
      // Cleared: back to stock.
      await put(TECH, `/jobs/${job}/chip-maps/${mapId}`, { chipStatus: { '1': 'replaced' } }).expect(200);
      expect(await left()).toBe(4);
      const [row] = await chipRows();
      expect(row.qty).toBe(1);
      expect((await detail()).workEvidence).toMatchObject({ workType: 'chip_replacement' });
      // They go back only from the map.
      expect((await http().delete(`/api/v1/jobs/${job}/parts/${row.id}`).set('Authorization', `Bearer ${tokens[ADMIN]}`).expect(409)).body.code).toBe('CHIP_MAP_PART');

      // Too few left: nothing is saved, not the map either.
      await setLeft(1);
      const short = (await put(TECH, `/jobs/${job}/chip-maps/${mapId}`, { chipStatus: { '1': 'replaced', '2': 'replaced', '3': 'replaced' } }).expect(409)).body;
      expect(short).toMatchObject({ code: 'CHIP_STOCK_INSUFFICIENT', details: { available: 1, requested: 2 } });
      expect(await left()).toBe(1);
      expect((await detail()).chipMaps[0].chipStatus).toEqual({ '1': 'replaced' });

      // Not from stock: what was taken goes back. Picking the chip again takes it again. Only chips can be picked.
      await put(TECH, `/jobs/${job}/chip-maps/${mapId}`, { chipPartId: null }).expect(200);
      expect(await left()).toBe(2);
      expect(await chipRows()).toEqual([]);
      await put(TECH, `/jobs/${job}/chip-maps/${mapId}`, { chipPartId: chip.id }).expect(200);
      expect(await left()).toBe(1);
      expect((await put(TECH, `/jobs/${job}/chip-maps/${mapId}`, { chipPartId: fan.id }).expect(409)).body.code).toBe('NOT_A_CHIP');

      // Deleting the map puts its chips back; the job history says what moved.
      await http().delete(`/api/v1/jobs/${job}/chip-maps/${mapId}`).set('Authorization', `Bearer ${tokens[TECH]}`).expect(204);
      expect(await left()).toBe(2);
      expect(await chipRows()).toEqual([]);
      const notes = ((await detail()).events as Array<{ note: string | null }>).map((e) => e.note ?? '');
      expect(notes).toContain('Chip map Hashboard: Hash chip BM1398: 2 taken from stock (3 left)');
      expect(notes).toContain('Chip map Hashboard: Hash chip BM1398: 1 returned to stock');
      // The ledger has every movement, each on this job.
      const moves = await owner.stockMovement.findMany({ where: { jobId: job, partId: chip.id }, orderBy: { id: 'asc' }, select: { qty: true } });
      expect(moves.map((m) => m.qty)).toEqual([-2, -1, 2, 1, -1, 1]);

      // The chip is the one the TAAS board design names, even when the miner model lists another: no BM1368 in the
      // catalog, so nothing is picked and nothing is taken until the technician picks a chip.
      asic = 'BM1368';
      const miner = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ kind: 'miner', model: 'Antminer S19 Pro', serialNo: `CHM-${tag}`, reportedFault: 'Low hashrate' }] }).expect(201)).body;
      const mjob = miner.items[0].id as string;
      jobs.push(mjob);
      await post(TECH, `/jobs/${mjob}/transition`, { to: 'in_repair' }).expect(201);
      // Another design id: TAAS designs are cached by id.
      await post(TECH, `/jobs/${mjob}/chip-maps`, { designId: '00000000-0000-4000-8000-0000000000bc', slot: 'hb1', boardSerialNo: `ASM-${tag}-CHM-B1` }).expect(201);
      expect((await get(TECH, `/jobs/${mjob}`).expect(200)).body.chipMaps[0].chipPart).toBeNull();
    } finally {
      taas.mockRestore();
    }
  });

  it('accessories received with an item: saved at intake, on the job and the order, corrected until it goes back', async () => {
    const item = { kind: 'miner', model: 'Antminer S19', serialNo: `ACC-${tag}`, reportedFault: 'Fan error' };
    const bad = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ ...item, accessories: [{ name: ' ', qty: 1 }] }] }).expect(400)).body;
    expect(bad.details[0].path.slice(0, 3)).toEqual(['items', 0, 'accessories']);
    const order = (await post(ADMIN, '/orders', { customerId: customer, siteId: bangkok, items: [{ ...item, accessories: [{ name: 'Box', qty: 1 }, { name: 'Power cord', qty: 1 }, { name: 'power cord', qty: 1 }] }] }).expect(201)).body;
    const job = order.items[0].id as string;
    jobs.push(job);
    const d = (await get(TECH, `/jobs/${job}`).expect(200)).body;
    expect(d.accessories).toEqual([{ name: 'Box', qty: 1 }, { name: 'Power cord', qty: 2 }]);
    expect(d.can.accessories).toBe(false); // the bench sees them, the staff who receive orders correct them
    expect(d.events.some((e: { note: string | null }) => e.note === 'Received with it: Box, Power cord × 2')).toBe(true);
    expect((await get(ADMIN, `/orders/${order.id}`).expect(200)).body.items[0].accessories).toHaveLength(2);

    await put(TECH, `/jobs/${job}/accessories`, [{ name: 'Fan', qty: 4 }]).expect(403);
    expect((await get(ADMIN, `/jobs/${job}`).expect(200)).body.can.accessories).toBe(true);
    expect((await put(ADMIN, `/jobs/${job}/accessories`, [{ name: 'Box', qty: 1 }, { name: 'Fan', qty: 4 }]).expect(200)).body.accessories).toEqual([{ name: 'Box', qty: 1 }, { name: 'Fan', qty: 4 }]);
    expect((await get(ADMIN, `/jobs/${job}`).expect(200)).body.events.at(-1).note).toBe('Accessories: Box, Fan × 4');
    await owner.job.update({ where: { id: job }, data: { status: 'dispatched', dispatchedAt: new Date() } });
    expect((await put(ADMIN, `/jobs/${job}/accessories`, []).expect(409)).body.code).toBe('JOB_CLOSED');
  });

  it('stock in and adjust need the right role; adjust needs a reason', async () => {
    await post(TECH, '/stock/in', { siteId: bangkok, partId: part, qty: 5 }).expect(403);
    await post(STOCK, '/stock/in', { siteId: bangkok, partId: part, qty: 5, reason: `test ${tag}` }).expect(201);
    expect(await qty()).toBe(5);
    await post(STOCK, '/stock/adjust', { siteId: bangkok, partId: part, countedQty: 2 }).expect(400);
    const r = await post(STOCK, '/stock/adjust', { siteId: bangkok, partId: part, countedQty: 2, reason: `count ${tag}` }).expect(201);
    expect(r.body.qty).toBe(2);
    await post(MANAGER, '/stock/in', { siteId: bangkok, partId: part, qty: 1, reason: `test ${tag}` }).expect(403);
  });

  it('sends parts to another site; only the receiving site confirms; the sender can cancel', async () => {
    const at = async (siteId: string) => (await owner.siteStock.findUnique({ where: { siteId_partId: { siteId, partId: part } } }))?.qty ?? 0;
    const bkk = await at(bangkok);
    const t1 = (await post(ADMIN, '/stock/transfers', { fromSiteId: bangkok, toSiteId: chonburi, partId: part, qty: 1 }).expect(201)).body;
    expect(await at(bangkok)).toBe(bkk - 1);
    await post(STOCK, `/stock/transfers/${t1.id}/receive`).expect(403); // Bangkok stock keeper is not at Chonburi
    await post(MANAGER, `/stock/transfers/${t1.id}/receive`).expect(201); // Chonburi site manager
    expect(await at(chonburi)).toBe(chonburiBefore + 1);
    await post(MANAGER, `/stock/transfers/${t1.id}/receive`).expect(409);

    const t2 = (await post(STOCK, '/stock/transfers', { fromSiteId: bangkok, toSiteId: chonburi, partId: part, qty: 1 }).expect(201)).body;
    await post(STOCK, `/stock/transfers/${t2.id}/cancel`).expect(201);
    expect(await at(bangkok)).toBe(bkk - 1);
    await post(MANAGER, '/stock/transfers', { fromSiteId: bangkok, toSiteId: chonburi, partId: part, qty: 1 }).expect(403); // not the manager's site
    expect((await post(ADMIN, '/stock/transfers', { fromSiteId: bangkok, toSiteId: chonburi, partId: part, qty: 10_000 }).expect(409)).body.code).toBe('STOCK_INSUFFICIENT');
  });
  it('repair photos: whoever works on the job add them, photo roles see them in device history, others cannot', async () => {
    const r = (await receive(ADMIN, `PHOTO-${tag}`).expect(201)).body;
    jobs.push(r.id);
    // A tiny JPEG: the API checks the first bytes, not the name.
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
    const body = { kind: 'damage', component: 'Hashboard 2', caption: 'Burnt chip', data: jpeg.toString('base64') };

    await get(STOCK, `/jobs/${r.id}/photos`).expect(403);
    await post(STOCK, `/jobs/${r.id}/photos`, body).expect(403);
    expect((await post(ADMIN, `/jobs/${r.id}/photos`, { ...body, data: Buffer.from('hello').toString('base64') }).expect(400)).body.code).toBe('PHOTO_TYPE');
    await post(TECH, `/jobs/${r.id}/photos`, body).expect(403); // not the technician's job

    const photo = (await post(ADMIN, `/jobs/${r.id}/photos`, body).expect(201)).body;
    expect(photo).toMatchObject({ kind: 'damage', component: 'Hashboard 2', caption: 'Burnt chip', canDelete: true });
    const list = (await get(ADMIN, `/jobs/${r.id}/photos`).expect(200)).body;
    expect(list.photos).toHaveLength(1);
    expect(list.canAdd).toBe(true);

    const file = await get(ADMIN, `/job-photos/${photo.id}/file`).buffer(true).expect(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(file.body as Buffer, jpeg)).toBe(0);
    await get(STOCK, `/job-photos/${photo.id}/file`).expect(403);
    await get(OTHER, `/job-photos/${photo.id}/file`).expect(404);

    const deviceId = (await get(ADMIN, `/jobs/${r.id}`).expect(200)).body.device.id;
    const seen = (who: string) => get(who, `/devices/${deviceId}/history`).expect(200).then((x) => x.body.jobs[0].photos as unknown[]);
    expect(await seen(TECH)).toHaveLength(1); // other technicians see earlier repairs' photos
    expect(await seen(STOCK)).toHaveLength(0);

    const events = (await get(ADMIN, `/jobs/${r.id}`).expect(200)).body.events.map((e: { note: string | null }) => e.note);
    expect(events).toContain('Photo added: Damage · Hashboard 2 (Burnt chip)');

    await del(TECH, `/jobs/${r.id}/photos/${photo.id}`).expect(403);
    await del(ADMIN, `/jobs/${r.id}/photos/${photo.id}`).expect(204);
    expect((await get(ADMIN, `/jobs/${r.id}/photos`).expect(200)).body.photos).toHaveLength(0);
    await get(ADMIN, `/job-photos/${photo.id}/file`).expect(404);
  });

  it('stores serials in capitals', async () => {
    const r = await receive(ADMIN, `t-${tag}-low`).expect(201);
    jobs.push(r.body.id);
    expect(await owner.device.count({ where: { serialNo: `T-${tag}-LOW` } })).toBe(1);
  });
});
