import 'dotenv/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/main.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

// Relies on the demo seed. Every change made here is put back in afterAll.
const PW = 'Demo1234!';
const OWNER = 'owner@bmerc.demo';
const ADMIN = 'admin@siamhash.demo';
const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.MIGRATE_DATABASE_URL }) });

const appDb = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

describe('Platform owner console (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const tokens: Record<string, string> = {};
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const get = (who: string, path: string) => http().get(`/api/v1${path}`).set(auth(who));
  const post = (who: string, path: string, body: object = {}) => http().post(`/api/v1${path}`).set(auth(who)).send(body);
  const patch = (who: string, path: string, body: object) => http().patch(`/api/v1${path}`).set(auth(who)).send(body);

  let eastern: { id: string; status: 'active' | 'suspended' | 'closed' };
  let basic: { id: string; priceCents: number; features: unknown };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    for (const email of [OWNER, ADMIN]) {
      tokens[email] = (await http().post('/api/v1/auth/login').send({ email, password: PW }).expect(200)).body.accessToken;
    }
    eastern = await owner.company.findFirstOrThrow({ where: { name: 'Eastern ASIC Lab' }, select: { id: true, status: true } });
    basic = await owner.plan.findUniqueOrThrow({ where: { code: 'basic' }, select: { id: true, priceCents: true, features: true } });
  });

  afterAll(async () => {
    await owner.company.update({ where: { id: eastern.id }, data: { status: eastern.status } });
    await owner.subscription.update({ where: { companyId: eastern.id }, data: { status: 'active' } });
    await owner.$executeRaw`UPDATE subscriptions SET override_limits = NULL WHERE company_id = ${eastern.id}::uuid`;
    await owner.plan.update({ where: { id: basic.id }, data: { priceCents: basic.priceCents, features: basic.features as string[] } });
    await owner.$disconnect();
    await appDb.$disconnect();
    await app.close();
  });

  it('is for the platform owner only', async () => {
    for (const path of ['/platform/overview', '/platform/companies', '/platform/plans', '/platform/invoices', '/platform/audit-logs', '/platform/health']) {
      await get(ADMIN, path).expect(403);
    }
  });

  it('shows job numbers per company but never the jobs themselves', async () => {
    const list = (await get(OWNER, '/platform/companies').expect(200)).body as Array<{ name: string; jobs: { open: number } }>;
    const siam = list.find((c) => c.name === 'Siam Hash Repair Co.')!;
    expect(siam.jobs.open).toBeGreaterThan(0);
    await get(OWNER, '/jobs').expect(403);
    const overview = (await get(OWNER, '/platform/overview').expect(200)).body;
    expect(overview.jobs.open).toBeGreaterThan(0);
    expect(overview.revenue).toHaveLength(6);
    // "To confirm" counts only invoices with proof attached, like the Pending payments page.
    const open = (await get(OWNER, '/platform/invoices?status=open').expect(200)).body.items as Array<{ slipUploadedAt: string | null }>;
    expect(overview.toConfirm).toBe(open.filter((i) => i.slipUploadedAt).length);
    expect(overview.pendingPayments).toBe(open.length);
  });

  it('counts the technicians at each site (teams sit behind row-level security)', async () => {
    const list = (await get(OWNER, '/platform/companies').expect(200)).body as Array<{ id: string; name: string }>;
    const siam = list.find((c) => c.name === 'Siam Hash Repair Co.')!;
    const detail = (await get(OWNER, `/platform/companies/${siam.id}`).expect(200)).body as { sites: Array<{ technicians: number }> };
    expect(detail.sites.reduce((a, s) => a + s.technicians, 0)).toBeGreaterThan(0);
    const sites = (await get(OWNER, '/platform/sites').expect(200)).body as Array<{ technicians: number }>;
    expect(sites.reduce((a, s) => a + s.technicians, 0)).toBeGreaterThan(0);
  });

  it('overrides limits with a reason, logs it, and can go back to the plan', async () => {
    await patch(OWNER, `/platform/companies/${eastern.id}/limits`, { maxJobsPerMonth: 75 }).expect(400); // no reason
    await patch(OWNER, `/platform/companies/${eastern.id}/limits`, { maxJobsPerMonth: 75, reason: 'Agreed pilot' }).expect(200);
    let c = (await get(OWNER, `/platform/companies/${eastern.id}`).expect(200)).body;
    expect(c.limits.jobsPerMonth).toBe(75);
    const log = await owner.auditLog.findFirst({ where: { action: 'platform.limits_changed', entityId: eastern.id }, orderBy: { id: 'desc' } });
    expect(log?.after).toMatchObject({ reason: 'Agreed pilot' });
    await patch(OWNER, `/platform/companies/${eastern.id}/limits`, { reset: true, reason: 'Back to plan' }).expect(200);
    c = (await get(OWNER, `/platform/companies/${eastern.id}`).expect(200)).body;
    expect(c.limits.jobsPerMonth).toBe(200); // Basic plan
  });

  it('suspends and activates a company', async () => {
    await post(OWNER, `/platform/companies/${eastern.id}/suspend`, { reason: 'test' }).expect(201);
    expect((await owner.company.findUniqueOrThrow({ where: { id: eastern.id } })).status).toBe('suspended');
    const admin = (await http().post('/api/v1/auth/login').send({ email: 'admin@easternasic.demo', password: PW }).expect(200)).body.accessToken;
    await http().get('/api/v1/customers').set({ Authorization: `Bearer ${admin}` }).expect(403);
    await post(OWNER, `/platform/companies/${eastern.id}/activate`).expect(201);
    await http().get('/api/v1/customers').set({ Authorization: `Bearer ${admin}` }).expect(200);
    expect((await owner.subscription.findUniqueOrThrow({ where: { companyId: eastern.id } })).status).toBe('active');
  });

  it('edits a plan and refuses to mark a paid invoice as paid again', async () => {
    const r = await patch(OWNER, `/platform/plans/${basic.id}`, { priceCents: 12_300, features: ['One', 'Two'] }).expect(200);
    expect(r.body).toMatchObject({ priceCents: 12_300, features: ['One', 'Two'] });
    const paid = (await get(OWNER, '/platform/invoices?status=paid').expect(200)).body.items[0];
    await post(OWNER, `/platform/invoices/${paid.id}/mark-paid`, { paymentRef: 'again' }).expect(409);
    await post(OWNER, `/platform/invoices/${paid.id}/reject`).expect(409);
  });

  it('lists sites, revenue, reports and health', async () => {
    const sites = (await get(OWNER, '/platform/sites').expect(200)).body;
    expect(sites.length).toBeGreaterThan(0);
    expect(sites[0]).not.toHaveProperty('partsInStock');
    expect((await get(OWNER, '/platform/revenue?period=week').expect(200)).body.rows).toHaveLength(4);
    expect((await get(OWNER, '/platform/reports?period=day').expect(200)).body.newCompanies).toHaveLength(7);
    expect((await get(OWNER, '/platform/health').expect(200)).body.database.ok).toBe(true);
  });
  it("has no access to a company's parts, stock or customers (decided 2026-11-24)", async () => {
    await get(OWNER, '/platform/stock').expect(404);
    const companies = (await get(OWNER, '/platform/companies').expect(200)).body;
    expect(companies[0]).not.toHaveProperty('lowStock');
    expect((await get(OWNER, '/platform/overview').expect(200)).body).not.toHaveProperty('lowStock');
    // The database refuses too: with the platform flag on, the app role reads sites but no stock or customer rows.
    const rows = await appDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.platform_admin', 'on', true)`;
      return tx.$queryRaw<Array<Record<string, bigint>>>`SELECT
        (SELECT count(*) FROM sites) AS sites, (SELECT count(*) FROM parts) AS parts, (SELECT count(*) FROM site_stock) AS stock,
        (SELECT count(*) FROM stock_movements) AS movements, (SELECT count(*) FROM stock_transfers) AS transfers, (SELECT count(*) FROM customers) AS customers`;
    });
    expect(Number(rows[0].sites)).toBeGreaterThan(0);
    expect(rows[0]).toMatchObject({ parts: 0n, stock: 0n, movements: 0n, transfers: 0n, customers: 0n });
  });
  it('account support: edits company details and helps staff, logged in the company, never for company admins', async () => {
    const put = (who: string, path: string, body: object) => http().patch(`/api/v1${path}`).set(auth(who)).send(body);
    const before = await owner.company.findUniqueOrThrow({ where: { id: eastern.id }, select: { name: true, billingEmail: true } });
    try {
      await get(ADMIN, `/platform/companies/${eastern.id}/staff`).expect(403);
      const staff = (await get(OWNER, `/platform/companies/${eastern.id}/staff`).expect(200)).body;
      const admin = staff.users.find((u: { email: string }) => u.email === 'admin@easternasic.demo');
      expect(admin).toMatchObject({ role: 'company_admin', status: 'active' });
      expect(staff.users[0]).not.toHaveProperty('passwordHash');

      await put(OWNER, `/platform/companies/${eastern.id}`, { billingEmail: 'not-an-email' }).expect(400);
      const c = (await put(OWNER, `/platform/companies/${eastern.id}`, { name: 'Eastern ASIC Lab (support test)', billingEmail: 'billing@eastern.demo' }).expect(200)).body;
      expect(c).toMatchObject({ name: 'Eastern ASIC Lab (support test)', billingEmail: 'billing@eastern.demo' });

      // The only admin cannot be switched off or demoted, even by the platform owner.
      expect((await post(OWNER, `/platform/companies/${eastern.id}/users/${admin.id}/deactivate`).expect(409)).body.code).toBe('LAST_ADMIN');
      expect((await post(OWNER, `/platform/companies/${eastern.id}/users/${admin.id}/resend-invite`).expect(409)).body.code).toBe('ALREADY_ACCEPTED');
      await post(OWNER, `/platform/companies/${eastern.id}/users/${admin.id}/send-password-reset`).expect(200);
      await post(ADMIN, `/platform/companies/${eastern.id}/users/${admin.id}/send-password-reset`).expect(403);
      // A user of another company is not found through this company.
      const siamAdmin = await owner.user.findUniqueOrThrow({ where: { email: ADMIN }, select: { id: true } });
      await post(OWNER, `/platform/companies/${eastern.id}/users/${siamAdmin.id}/send-password-reset`).expect(404);

      const logs = await owner.auditLog.findMany({ where: { companyId: eastern.id, action: { in: ['platform.company_updated', 'platform.password_reset_sent'] } }, orderBy: { id: 'desc' }, take: 2 });
      expect(logs.map((l) => l.action).sort()).toEqual(['platform.company_updated', 'platform.password_reset_sent']);
    } finally {
      await owner.company.update({ where: { id: eastern.id }, data: before });
    }
  });
  it('income: paid plan invoices in a date range, before VAT, by period, method and plan', async () => {
    await get(ADMIN, '/platform/income?from=2026-01-01&to=2026-12-31').expect(403);
    await get(OWNER, '/platform/income?from=2026-12-31&to=2026-01-01').expect(400);
    await get(OWNER, '/platform/income?from=2026-01-01&to=2026-12-31&group=day').expect(400); // daily is at most 3 months
    const year = new Date().getUTCFullYear();
    const r = (await get(OWNER, `/platform/income?from=${year}-01-01&to=${year}-12-31&group=month`).expect(200)).body;
    expect(r.series).toHaveLength(12);
    const paid = await owner.invoice.findMany({ where: { status: 'paid', paidAt: { gte: new Date(`${year}-01-01T00:00:00Z`), lt: new Date(`${year + 1}-01-01T00:00:00Z`) } }, select: { amountCents: true, taxCents: true } });
    expect(r.netCents).toBe(paid.reduce((a, i) => a + i.amountCents, 0));
    expect(r.taxCents).toBe(paid.reduce((a, i) => a + i.taxCents, 0));
    expect(r.series.reduce((a: number, s: { netCents: number }) => a + s.netCents, 0)).toBe(r.netCents);
    expect(r.byMethod.reduce((a: number, m: { cents: number }) => a + m.cents, 0)).toBe(r.netCents);
    expect((await get(OWNER, `/platform/income?from=${year}-11-01&to=${year}-11-30&group=week`).expect(200)).body.series.length).toBeGreaterThanOrEqual(5);
  });
  it('creates a plan, hides it from sale, and deletes it only while nobody uses it', async () => {
    const del = (who: string, path: string) => http().delete(`/api/v1${path}`).set(auth(who));
    const name = `Enterprise ${Date.now()}`;
    await post(ADMIN, '/platform/plans', { name, priceCents: 99900 }).expect(403);
    await post(OWNER, '/platform/plans', { name: 'Basic', priceCents: 100 }).expect(409); // name taken
    const p = (await post(OWNER, '/platform/plans', { name, priceCents: 99900, maxSites: null, features: ['Everything in Pro', 'Priority support'] }).expect(201)).body;
    try {
      expect(p).toMatchObject({ name, priceCents: 99900, isActive: true, companies: 0 });
      expect(p.code).toMatch(/^enterprise-\d+$/);
      expect((await http().get('/api/v1/plans').expect(200)).body.some((x: { name: string }) => x.name === name)).toBe(true); // on the landing page
      await patch(OWNER, `/platform/plans/${p.id}`, { isActive: false }).expect(200);
      expect((await http().get('/api/v1/plans').expect(200)).body.some((x: { name: string }) => x.name === name)).toBe(false);
      const basicPlan = await owner.plan.findUniqueOrThrow({ where: { code: 'basic' } });
      expect((await patch(OWNER, `/platform/plans/${basicPlan.id}`, { isActive: false }).expect(409)).body.code).toBe('PLAN_REQUIRED');
      expect((await del(OWNER, `/platform/plans/${basicPlan.id}`).expect(409)).body.code).toBe('PLAN_REQUIRED');
      await del(OWNER, `/platform/plans/${p.id}`).expect(204);
    } finally {
      await owner.plan.deleteMany({ where: { id: p.id } });
    }
  });
  it('trend charts: money, new companies, job counts per month and companies per plan; owner only', async () => {
    await get(ADMIN, '/platform/trends').expect(403);
    await get(OWNER, '/platform/trends?months=7').expect(400);
    const r = (await get(OWNER, '/platform/trends?months=12').expect(200)).body;
    expect(r.months).toHaveLength(12);
    expect(r.months[11]).toHaveProperty('jobsReceived');
    expect(r.months.reduce((a: number, m: { jobsReceived: number }) => a + m.jobsReceived, 0)).toBeGreaterThan(0); // counts work through row-level security
    expect(r.plans.length).toBeGreaterThan(0);
    expect((await get(OWNER, '/platform/trends').expect(200)).body.months).toHaveLength(6);
  });
  it('reports: new companies, job counts and money per period in a date range; companies by plan today', async () => {
    await get(ADMIN, '/platform/report?from=2026-01-01&to=2026-12-31').expect(403);
    await get(OWNER, '/platform/report?from=2026-12-31&to=2026-01-01').expect(400);
    const year = new Date().getUTCFullYear();
    const r = (await get(OWNER, `/platform/report?from=${year}-01-01&to=${year}-12-31&group=month`).expect(200)).body;
    expect(r.series).toHaveLength(12);
    expect(r.totals.newCompanies).toBe(r.newCompanies.length);
    expect(r.series.reduce((a: number, s: { jobsReceived: number }) => a + s.jobsReceived, 0)).toBe(r.totals.jobsReceived);
    expect(r.totals.jobsReceived).toBeGreaterThan(0); // counts work through row-level security
    expect(r.byPlan.length).toBeGreaterThan(0);
    expect(r.today.companies).toBeGreaterThanOrEqual(r.today.active);
    const w = (await get(OWNER, `/platform/report?from=${year}-11-01&to=${year}-11-30&group=week`).expect(200)).body;
    expect(w.series.length).toBeGreaterThanOrEqual(5);
  });
  it('social links: the owner saves them, the home page reads them, bad links are refused, others cannot change them', async () => {
    const put = (who: string, body: object) => http().put('/api/v1/platform/social-links').set(auth(who)).send(body);
    const before = (await get(OWNER, '/platform/social-links').expect(200)).body as Record<string, string>;
    try {
      const saved = (await put(OWNER, { line: '@bmerc', facebook: 'facebook.com/bmerc', youtube: '' }).expect(200)).body;
      expect(saved).toEqual({ line: 'https://line.me/R/ti/p/%40bmerc', facebook: 'https://facebook.com/bmerc' });
      expect((await http().get('/api/v1/social-links').expect(200)).body).toEqual(saved); // public, no log-in
      const bad = (await put(OWNER, { facebook: 'javascript:alert(1)', x: 'my page' }).expect(400)).body;
      expect(bad.details.map((i: { path: string[] }) => i.path[0]).sort()).toEqual(['facebook', 'x']);
      await put(ADMIN, { line: '@hack' }).expect(403);
      expect((await http().get('/api/v1/social-links').expect(200)).body).toEqual(saved);
    } finally {
      await put(OWNER, before).expect(200);
    }
  });
});
