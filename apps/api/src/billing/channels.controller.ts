import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError, notFound, parse } from '../common/http.js';
import { PageQuery, pageArgs, paged, uuid } from '../common/paging.js';
import { CurrentUser, PlatformOnly } from '../auth/decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { USDT_NETWORKS } from './crypto.controller.js';
import { cardPaymentsOn } from './stripe.js';

// Payments → payment channels (owner's request 2026-12-04, modelled on the TAAS "Payment Channels" page): every way
// companies can pay a plan invoice in one place. Several USDT wallets and bank accounts can be kept, but only one of
// each kind is switched on at a time (that is the one companies see at checkout). Card (Stripe) is set up with keys on
// the server, never typed here, so it is shown read-only. Also Transactions → Payment slips.

const text = (max: number) => z.string().trim().max(max);
const UsdtFields = z.object({
  network: z.enum(USDT_NETWORKS, { error: 'Choose the network' }),
  address: text(200).min(10, 'This does not look like a wallet address').regex(/^[A-Za-z0-9:._-]+$/, 'A wallet address has only letters and numbers'),
  note: text(300).nullable().optional(),
});
const BankFields = z.object({
  accountName: text(200).min(2, 'Enter the account name'),
  bankName: text(200).min(2, 'Enter the bank name'),
  accountNumber: text(64).min(4, 'Enter the account number or IBAN').regex(/^[A-Za-z0-9 -]+$/, 'An account number has only letters, numbers, spaces and dashes'),
  swift: text(11).regex(/^[A-Za-z]{6}[A-Za-z0-9]{2}([A-Za-z0-9]{3})?$/, 'A SWIFT / BIC code has 8 or 11 letters and numbers'),
  bankAddress: text(300).nullable().optional(),
  note: text(300).nullable().optional(),
});
const ActiveBody = z.object({ active: z.boolean() });
const Kind = z.enum(['usdt', 'wire']);

const walletSelect = { id: true, coin: true, network: true, address: true, note: true, isActive: true, createdAt: true, updatedAt: true } as const;
const bankSelect = { id: true, accountName: true, bankName: true, accountNumber: true, swift: true, bankAddress: true, note: true, isActive: true, createdAt: true, updatedAt: true } as const;

@Controller('platform')
@PlatformOnly()
export class PaymentChannelsController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  @Get('payment-channels')
  async list() {
    const [wallets, banks] = await Promise.all([
      this.db.raw.cryptoWallet.findMany({ where: { coin: 'USDT' }, orderBy: { createdAt: 'desc' }, select: walletSelect }),
      this.db.raw.bankAccount.findMany({ orderBy: { createdAt: 'desc' }, select: bankSelect }),
    ]);
    const key = process.env.STRIPE_SECRET_KEY ?? '';
    return {
      card: {
        on: cardPaymentsOn(),
        // Which Stripe account kind is connected, from the key's prefix; the key itself never leaves the server.
        mode: key.startsWith('sk_live') || key.startsWith('rk_live') ? 'live' : key ? 'test' : null,
        webhook: !!process.env.STRIPE_WEBHOOK_SECRET,
      },
      wallets,
      banks,
    };
  }

  @Post('payment-channels/:kind')
  async create(@CurrentUser() me: AuthUser, @Param('kind') kindRaw: string, @Body() body: unknown, @Req() req: Request) {
    const kind = parse(Kind, kindRaw);
    // A new channel is switched on at once (and the other one of its kind off) unless sent with active: false.
    const active = (body as { active?: unknown } | null)?.active !== false;
    const after = await this.db.raw.$transaction(async (tx) => {
      if (kind === 'usdt') {
        const b = parse(UsdtFields, body);
        if (active) await tx.cryptoWallet.updateMany({ where: { coin: 'USDT', isActive: true }, data: { isActive: false } });
        return tx.cryptoWallet.create({ data: { coin: 'USDT', network: b.network, address: b.address, note: b.note || null, isActive: active }, select: walletSelect });
      }
      const b = parse(BankFields, body);
      if (active) await tx.bankAccount.updateMany({ where: { isActive: true }, data: { isActive: false } });
      return tx.bankAccount.create({
        data: { accountName: b.accountName, bankName: b.bankName, accountNumber: b.accountNumber.toUpperCase(), swift: b.swift.toUpperCase(), bankAddress: b.bankAddress || null, note: b.note || null, isActive: active },
        select: bankSelect,
      });
    });
    await this.audit.log({ actorUserId: me.id, action: 'platform.payment_channel_added', entityType: kind === 'usdt' ? 'crypto_wallet' : 'bank_account', entityId: after.id, after, ip: req.ip });
    return after;
  }

  /** Edit the details. Slips already sent keep the details they were paid to (they store their own copy). */
  @Patch('payment-channels/:kind/:id')
  async update(@CurrentUser() me: AuthUser, @Param('kind') kindRaw: string, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const kind = parse(Kind, kindRaw);
    const channelId = parse(uuid, id);
    let before: object | null;
    let after: object;
    if (kind === 'usdt') {
      const b = parse(UsdtFields, body);
      before = await this.db.raw.cryptoWallet.findFirst({ where: { id: channelId, coin: 'USDT' }, select: walletSelect });
      if (!before) throw notFound('Wallet');
      after = await this.db.raw.cryptoWallet.update({ where: { id: channelId }, data: { network: b.network, address: b.address, note: b.note || null }, select: walletSelect });
    } else {
      const b = parse(BankFields, body);
      before = await this.db.raw.bankAccount.findUnique({ where: { id: channelId }, select: bankSelect });
      if (!before) throw notFound('Bank account');
      after = await this.db.raw.bankAccount.update({
        where: { id: channelId },
        data: { accountName: b.accountName, bankName: b.bankName, accountNumber: b.accountNumber.toUpperCase(), swift: b.swift.toUpperCase(), bankAddress: b.bankAddress || null, note: b.note || null },
        select: bankSelect,
      });
    }
    await this.audit.log({ actorUserId: me.id, action: 'platform.payment_channel_changed', entityType: kind === 'usdt' ? 'crypto_wallet' : 'bank_account', entityId: channelId, before, after, ip: req.ip });
    return after;
  }

  /** Switch on (the other one of the same kind goes off) or off (that kind is then not offered at checkout). */
  @Post('payment-channels/:kind/:id/active')
  @HttpCode(200)
  async setActive(@CurrentUser() me: AuthUser, @Param('kind') kindRaw: string, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const kind = parse(Kind, kindRaw);
    const channelId = parse(uuid, id);
    const { active } = parse(ActiveBody, body);
    await this.db.raw.$transaction(async (tx) => {
      if (kind === 'usdt') {
        if (!(await tx.cryptoWallet.findFirst({ where: { id: channelId, coin: 'USDT' } }))) throw notFound('Wallet');
        if (active) await tx.cryptoWallet.updateMany({ where: { coin: 'USDT', isActive: true, id: { not: channelId } }, data: { isActive: false } });
        await tx.cryptoWallet.update({ where: { id: channelId }, data: { isActive: active } });
      } else {
        if (!(await tx.bankAccount.findUnique({ where: { id: channelId } }))) throw notFound('Bank account');
        if (active) await tx.bankAccount.updateMany({ where: { isActive: true, id: { not: channelId } }, data: { isActive: false } });
        await tx.bankAccount.update({ where: { id: channelId }, data: { isActive: active } });
      }
    });
    await this.audit.log({ actorUserId: me.id, action: active ? 'platform.payment_channel_on' : 'platform.payment_channel_off', entityType: kind === 'usdt' ? 'crypto_wallet' : 'bank_account', entityId: channelId, ip: req.ip });
    return { active };
  }

  /** Only a channel that is switched off, so checkout never loses the one companies are paying to. */
  @Delete('payment-channels/:kind/:id')
  @HttpCode(204)
  async remove(@CurrentUser() me: AuthUser, @Param('kind') kindRaw: string, @Param('id') id: string, @Req() req: Request) {
    const kind = parse(Kind, kindRaw);
    const channelId = parse(uuid, id);
    const row = kind === 'usdt'
      ? await this.db.raw.cryptoWallet.findFirst({ where: { id: channelId, coin: 'USDT' }, select: walletSelect })
      : await this.db.raw.bankAccount.findUnique({ where: { id: channelId }, select: bankSelect });
    if (!row) throw notFound(kind === 'usdt' ? 'Wallet' : 'Bank account');
    if (row.isActive) throw new ApiError(HttpStatus.CONFLICT, 'CHANNEL_ON', 'Switch this channel off before deleting it');
    if (kind === 'usdt') await this.db.raw.cryptoWallet.delete({ where: { id: channelId } });
    else await this.db.raw.bankAccount.delete({ where: { id: channelId } });
    await this.audit.log({ actorUserId: me.id, action: 'platform.payment_channel_deleted', entityType: kind === 'usdt' ? 'crypto_wallet' : 'bank_account', entityId: channelId, before: row, ip: req.ip });
  }

  /**
   * Every payment slip companies sent (USDT and wire), newest first, for Transactions → Payment slips. Status comes
   * from the invoice: the slip it points at is Waiting (open) or Confirmed (paid); any other slip was rejected.
   */
  @Get('payment-slips')
  async slips(@Query() query: unknown) {
    const q = parse(PageQuery, query);
    const [rows, total] = await Promise.all([
      this.db.raw.invoiceSlip.findMany({
        orderBy: { createdAt: 'desc' },
        ...pageArgs(q),
        select: {
          id: true, coin: true, network: true, address: true, txid: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true, uploadedById: true,
          invoice: { select: { id: true, number: true, status: true, slipUrl: true, paidAt: true, amountCents: true, taxCents: true, currency: true, company: { select: { id: true, name: true } } } },
        },
      }),
      this.db.raw.invoiceSlip.count(),
    ]);
    const users = await this.db.raw.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.uploadedById))] } }, select: { id: true, fullName: true } });
    const name = new Map(users.map((u) => [u.id, u.fullName]));
    return paged(
      rows.map(({ invoice: inv, uploadedById, ...s }) => {
        const current = inv.slipUrl === `slip:${s.id}`;
        const status = current && inv.status === 'paid' ? 'confirmed' : current && inv.status === 'open' ? 'waiting' : inv.status === 'void' ? 'cancelled' : 'rejected';
        return {
          ...s,
          method: s.coin === 'WIRE' ? 'Wire transfer' : s.coin,
          status,
          by: name.get(uploadedById) ?? null,
          url: `/api/v1/platform/slips/${s.id}`,
          invoice: { id: inv.id, number: inv.number, totalCents: inv.amountCents + inv.taxCents, currency: inv.currency, paidAt: inv.paidAt },
          company: inv.company,
        };
      }),
      total,
      q,
    );
  }
}
