import 'dotenv/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/main.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

// In-app support: a company user writes, the platform owner answers in Support inbox. Relies on the demo seed;
// everything written here is removed in afterAll.
const PW = 'Demo1234!';
const TECH = 'tech@siamhash.demo';
const ADMIN = 'admin@siamhash.demo';
const OWNER = 'owner@bmerc.demo';
const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.MIGRATE_DATABASE_URL }) });

describe('Support messages (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const tokens: Record<string, string> = {};
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const get = (who: string, path: string) => http().get(`/api/v1${path}`).set(auth(who));
  const post = (who: string, path: string, body: object = {}) => http().post(`/api/v1${path}`).set(auth(who)).send(body);
  const started = new Date();
  let before: Map<string, { status: string; lastMessageAt: Date; userReadAt: Date | null; supportReadAt: Date | null }>;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    for (const email of [TECH, ADMIN, OWNER]) {
      tokens[email] = (await http().post('/api/v1/auth/login').send({ email, password: PW }).expect(200)).body.accessToken;
    }
    const rows = await owner.supportThread.findMany({ select: { id: true, status: true, lastMessageAt: true, userReadAt: true, supportReadAt: true } });
    before = new Map(rows.map(({ id, ...r }) => [id, r]));
  });

  afterAll(async () => {
    await owner.supportMessage.deleteMany({ where: { createdAt: { gte: started } } });
    await owner.supportThread.deleteMany({ where: { createdAt: { gte: started } } });
    for (const [id, r] of before) await owner.supportThread.update({ where: { id }, data: r });
    await owner.$disconnect();
    await app.close();
  });

  it('a user writes, the owner sees it as unread, answers, and only that user sees the answer', async () => {
    await post(TECH, '/support/messages', { body: '   ' }).expect(400);
    const m = (await post(TECH, '/support/messages', { body: 'The board page does not load' }).expect(201)).body;
    expect(m).toMatchObject({ fromSupport: false, body: 'The board page does not load' });

    // Company users cannot open the inbox; the owner has no Support button of their own.
    await get(ADMIN, '/platform/support/threads').expect(403);
    await get(OWNER, '/support/thread').expect(403);

    expect((await get(OWNER, '/platform/support/unread').expect(200)).body.count).toBeGreaterThanOrEqual(1);
    const list = (await get(OWNER, '/platform/support/threads').expect(200)).body as Array<{ id: string; unread: number; user: { email: string }; company: { name: string } }>;
    const t = list.find((x) => x.user.email === TECH)!;
    expect(t).toMatchObject({ unread: 1, company: { name: 'Siam Hash Repair Co.' } });

    const opened = (await get(OWNER, `/platform/support/threads/${t.id}`).expect(200)).body;
    expect(opened.messages.at(-1).body).toBe('The board page does not load');
    expect((await get(OWNER, '/platform/support/threads').expect(200)).body.find((x: { id: string }) => x.id === t.id).unread).toBe(0);

    await post(OWNER, `/platform/support/threads/${t.id}/messages`, { body: 'Please refresh with Ctrl+Shift+R' }).expect(201);
    expect((await get(TECH, '/support/unread').expect(200)).body.count).toBe(1);
    const mine = (await get(TECH, '/support/thread').expect(200)).body;
    expect(mine.messages.at(-1)).toMatchObject({ fromSupport: true, body: 'Please refresh with Ctrl+Shift+R' });
    await post(TECH, '/support/read').expect(204);
    expect((await get(TECH, '/support/unread').expect(200)).body.count).toBe(0);

    // Another person in the same company does not see this conversation.
    const other = (await get(ADMIN, '/support/thread').expect(200)).body;
    expect(other.messages.some((x: { body: string }) => x.body === 'The board page does not load')).toBe(false);

    // Solved, then a new message opens it again.
    await post(OWNER, `/platform/support/threads/${t.id}/status`, { status: 'solved' }).expect(200);
    expect((await get(TECH, '/support/thread').expect(200)).body.status).toBe('solved');
    await post(TECH, '/support/messages', { body: 'It happened again' }).expect(201);
    expect((await get(TECH, '/support/thread').expect(200)).body.status).toBe('open');
  });
});
