import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { AllowSuspended, CurrentUser, PlatformOnly, Roles } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';

// In-app support (owner's request 2026-12-04). Every company user has one conversation with the BMERC team; the
// platform owner answers from Support inbox. Nothing is sent by email. A user only ever sees their own thread.

const MessageBody = z.object({ body: z.string().trim().min(1, 'Write a message').max(2000, 'Keep it under 2000 characters') });
const StatusBody = z.object({ status: z.enum(['open', 'solved']) });
const ListQuery = z.object({ status: z.enum(['open', 'solved', 'all']).default('open') });

const messageSelect = { id: true, fromSupport: true, body: true, createdAt: true, authorId: true } as const;

/** Messages from the other side after the reader last opened the thread. */
const unreadFrom = (fromSupport: boolean, readAt: Date | null) => ({ fromSupport, ...(readAt ? { createdAt: { gt: readAt } } : {}) });

@Controller('support')
@Roles(...COMPANY_ROLES)
@AllowSuspended() // a suspended company can still ask for help
export class SupportController {
  constructor(private readonly db: DbService) {}

  private thread(me: AuthUser) {
    return this.db.raw.supportThread.findUnique({ where: { userId: me.id }, select: { id: true, status: true, userReadAt: true } });
  }

  /** The user's conversation (empty before their first message). */
  @Get('thread')
  async get(@CurrentUser() me: AuthUser) {
    const t = await this.thread(me);
    if (!t) return { status: null, messages: [], unread: 0 };
    const [messages, unread] = await Promise.all([
      this.db.raw.supportMessage.findMany({ where: { threadId: t.id }, orderBy: { createdAt: 'asc' }, take: 500, select: messageSelect }),
      this.db.raw.supportMessage.count({ where: { threadId: t.id, ...unreadFrom(true, t.userReadAt) } }),
    ]);
    return { status: t.status, messages: messages.map(({ authorId: _a, ...m }) => m), unread };
  }

  /** Answers not read yet, for the dot on the Support button. */
  @Get('unread')
  async unread(@CurrentUser() me: AuthUser) {
    const t = await this.thread(me);
    return { count: t ? await this.db.raw.supportMessage.count({ where: { threadId: t.id, ...unreadFrom(true, t.userReadAt) } }) : 0 };
  }

  @Post('messages')
  async send(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const { body: text } = parse(MessageBody, body);
    const now = new Date();
    return this.db.raw.$transaction(async (tx) => {
      const t = await tx.supportThread.upsert({
        where: { userId: me.id },
        create: { companyId: me.companyId!, userId: me.id, status: 'open', lastMessageAt: now, userReadAt: now },
        // A new message opens a solved conversation again.
        update: { status: 'open', lastMessageAt: now, userReadAt: now },
        select: { id: true },
      });
      const m = await tx.supportMessage.create({ data: { threadId: t.id, authorId: me.id, fromSupport: false, body: text, createdAt: now }, select: messageSelect });
      const { authorId: _a, ...out } = m;
      return out;
    });
  }

  @Post('read')
  @HttpCode(204)
  async read(@CurrentUser() me: AuthUser) {
    await this.db.raw.supportThread.updateMany({ where: { userId: me.id }, data: { userReadAt: new Date() } });
  }
}

@Controller('platform/support')
@PlatformOnly()
export class SupportInboxController {
  constructor(private readonly db: DbService) {}

  /** Conversations, newest first, with who wrote and whether there is something new to read. */
  @Get('threads')
  async list(@Query() query: unknown) {
    const { status } = parse(ListQuery, query);
    const threads = await this.db.raw.supportThread.findMany({
      where: status === 'all' ? {} : { status },
      orderBy: { lastMessageAt: 'desc' },
      take: 200,
      select: { id: true, companyId: true, userId: true, status: true, lastMessageAt: true, supportReadAt: true, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, fromSupport: true } } },
    });
    const [users, companies, unread] = await Promise.all([
      this.db.raw.user.findMany({ where: { id: { in: threads.map((t) => t.userId) } }, select: { id: true, fullName: true, email: true, role: true } }),
      this.db.raw.company.findMany({ where: { id: { in: [...new Set(threads.map((t) => t.companyId))] } }, select: { id: true, name: true } }),
      Promise.all(threads.map((t) => this.db.raw.supportMessage.count({ where: { threadId: t.id, ...unreadFrom(false, t.supportReadAt) } }))),
    ]);
    const user = new Map(users.map((u) => [u.id, u]));
    const company = new Map(companies.map((c) => [c.id, c.name]));
    return threads.map((t, i) => ({
      id: t.id,
      status: t.status,
      lastMessageAt: t.lastMessageAt,
      last: t.messages[0] ?? null,
      unread: unread[i],
      user: user.get(t.userId) ?? null,
      company: { id: t.companyId, name: company.get(t.companyId) ?? '—' },
    }));
  }

  /** Conversations with a message the platform owner has not read, for the menu badge. */
  @Get('unread')
  async unread() {
    const rows = await this.db.raw.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM support_threads t
      WHERE EXISTS (SELECT 1 FROM support_messages m WHERE m.thread_id = t.id AND NOT m.from_support
                    AND (t.support_read_at IS NULL OR m.created_at > t.support_read_at))`;
    return { count: Number(rows[0]?.n ?? 0) };
  }

  /** One conversation. Opening it marks it read. */
  @Get('threads/:id')
  async get(@Param('id') id: string) {
    const t = await this.db.raw.supportThread.findUnique({ where: { id: parse(uuid, id) }, select: { id: true, status: true, companyId: true, userId: true } });
    if (!t) throw notFound('Conversation');
    const [messages, user, company] = await Promise.all([
      this.db.raw.supportMessage.findMany({ where: { threadId: t.id }, orderBy: { createdAt: 'asc' }, take: 500, select: messageSelect }),
      this.db.raw.user.findUnique({ where: { id: t.userId }, select: { id: true, fullName: true, email: true, role: true, isActive: true } }),
      this.db.raw.company.findUnique({ where: { id: t.companyId }, select: { id: true, name: true } }),
      this.db.raw.supportThread.update({ where: { id: t.id }, data: { supportReadAt: new Date() } }),
    ]);
    return { id: t.id, status: t.status, user, company, messages: messages.map(({ authorId: _a, ...m }) => m) };
  }

  @Post('threads/:id/messages')
  async reply(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const { body: text } = parse(MessageBody, body);
    const threadId = parse(uuid, id);
    const now = new Date();
    return this.db.raw.$transaction(async (tx) => {
      const t = await tx.supportThread.findUnique({ where: { id: threadId }, select: { id: true } });
      if (!t) throw notFound('Conversation');
      await tx.supportThread.update({ where: { id: t.id }, data: { lastMessageAt: now, supportReadAt: now } });
      const { authorId: _a, ...m } = await tx.supportMessage.create({ data: { threadId: t.id, authorId: me.id, fromSupport: true, body: text, createdAt: now }, select: messageSelect });
      return m;
    });
  }

  @Post('threads/:id/status')
  @HttpCode(200)
  async setStatus(@Param('id') id: string, @Body() body: unknown) {
    const { status } = parse(StatusBody, body);
    const r = await this.db.raw.supportThread.updateMany({ where: { id: parse(uuid, id) }, data: { status } });
    if (!r.count) throw notFound('Conversation');
    return { status };
  }
}
