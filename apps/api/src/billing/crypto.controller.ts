import { Body, Controller, Get, HttpStatus, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError, conflict, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { AllowSuspended, CurrentUser, PlatformOnly, Roles } from '../auth/decorators.js';
import type { AuthUser } from '../auth/auth-user.js';

// Crypto payment by hand (owner's decision 2026-12-02): USDT only, into one wallet the platform owner sets (network +
// address). A company sends the plan's US dollar price as the same number of USDT and uploads a screenshot; the
// invoice then waits in Pending payments until the owner checks it and presses Money received (or Not received).

/** Same list as USDT_NETWORKS in @bmerc/shared (the API keeps its own copy, like region.ts). */
export const USDT_NETWORKS = ['TRC20 (Tron)', 'BEP20 (BNB Smart Chain)', 'ERC20 (Ethereum)', 'Solana', 'Polygon', 'TON'] as const;

/** Largest slip accepted, after decoding. The page shrinks photos before sending them. */
export const MAX_SLIP_BYTES = 4 * 1024 * 1024;

// An empty address means "do not offer USDT".
const UsdtBody = z.object({
  network: z.enum(USDT_NETWORKS, { error: 'Choose the network' }),
  address: z.union([z.literal(''), z.string().trim().min(10, 'This does not look like a wallet address').max(200).regex(/^[A-Za-z0-9:._-]+$/, 'A wallet address has only letters and numbers')]),
  note: z.string().trim().max(300).nullable().optional(),
});

const SlipBody = z.object({
  walletId: z.uuid({ error: 'The USDT wallet is missing. Reload the page' }),
  txid: z.string().trim().max(200).regex(/^[A-Za-z0-9:_-]*$/, 'A transaction ID has only letters and numbers').optional(),
  fileName: z.string().trim().min(1).max(200),
  /** The file, base64 encoded. */
  data: z.string().min(1),
});

/** What the file really is, from its first bytes; the type the browser claims is not trusted. */
export function sniff(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

const walletSelect = { id: true, coin: true, network: true, address: true, note: true, isActive: true, sortOrder: true } as const;
const slipMeta = { id: true, coin: true, network: true, address: true, txid: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true } as const;

/** The USDT wallet offered now, or null. */
const currentUsdt = (db: DbService) => db.raw.cryptoWallet.findFirst({ where: { coin: 'USDT', isActive: true }, orderBy: { updatedAt: 'desc' }, select: walletSelect });

/** Sends a stored slip. Only images and PDFs are ever stored; the headers stop a browser from running anything in it. */
function sendSlip(res: Response, slip: { fileName: string; contentType: string; data: Uint8Array }) {
  res.setHeader('Content-Type', slip.contentType);
  res.setHeader('Content-Disposition', `inline; filename="${slip.fileName.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(Buffer.from(slip.data));
}

@Controller('billing')
@Roles('company_admin')
@AllowSuspended()
export class CryptoBillingController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** The USDT wallet to pay into, or null when the platform owner has not set one (USDT is then not offered). */
  @Get('usdt-wallet')
  async wallet() {
    return { wallet: await currentUsdt(this.db) };
  }

  /** The company sent coins and attaches the slip. The invoice stays open until the platform owner confirms it. */
  @Post('invoices/:id/crypto-slip')
  async uploadSlip(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(SlipBody, body);
    const companyId = me.companyId!;
    const data = Buffer.from(b.data, 'base64');
    if (data.length === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'SLIP_EMPTY', 'The file is empty');
    if (data.length > MAX_SLIP_BYTES) throw new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, 'SLIP_TOO_LARGE', 'The file is too large. Use a picture or PDF under 4 MB');
    const contentType = sniff(data);
    if (!contentType) throw new ApiError(HttpStatus.BAD_REQUEST, 'SLIP_TYPE', 'Attach a picture (JPG, PNG, WebP) or a PDF of the transfer');

    // A wallet the owner replaced while the company was paying is refused: the page shows the current one again.
    const wallet = await this.db.raw.cryptoWallet.findFirst({ where: { id: b.walletId, isActive: true }, select: walletSelect });
    if (!wallet) throw notFound('Wallet');
    const inv = await this.db.raw.invoice.findFirst({ where: { id: parse(uuid, id), companyId }, select: { id: true, status: true, number: true } });
    if (!inv) throw notFound('Invoice');
    if (inv.status !== 'open') throw conflict('INVOICE_NOT_OPEN', 'This invoice is already settled');

    const ref = `${wallet.coin} (${wallet.network})${b.txid ? ` · TX ${b.txid}` : ''}`;
    const slip = await this.db.raw.$transaction(async (tx) => {
      const s = await tx.invoiceSlip.create({
        data: {
          invoiceId: inv.id, companyId, coin: wallet.coin, network: wallet.network, address: wallet.address, txid: b.txid || null,
          fileName: b.fileName, contentType, sizeBytes: data.length, data, uploadedById: me.id,
        },
        select: slipMeta,
      });
      // Reported: the invoice shows "Payment reported" and goes to Pending payments → To confirm.
      const done = await tx.invoice.updateMany({ where: { id: inv.id, status: 'open' }, data: { slipUrl: `slip:${s.id}`, slipUploadedAt: new Date(), paymentRef: ref } });
      if (!done.count) throw conflict('INVOICE_NOT_OPEN', 'This invoice is already settled');
      return s;
    });
    await this.audit.log({ companyId, actorUserId: me.id, action: 'billing.crypto_slip', entityType: 'invoice', entityId: inv.id, after: { slip: slip.id, coin: wallet.coin, network: wallet.network, txid: b.txid ?? null }, ip: req.ip });
    return slip;
  }

  /** The latest slip on one of this company's invoices. */
  @Get('invoices/:id/slip')
  async slip(@CurrentUser() me: AuthUser, @Param('id') id: string, @Res() res: Response) {
    const slip = await this.db.raw.invoiceSlip.findFirst({ where: { invoiceId: parse(uuid, id), companyId: me.companyId! }, orderBy: { createdAt: 'desc' }, select: { fileName: true, contentType: true, data: true } });
    if (!slip) throw notFound('Slip');
    sendSlip(res, slip);
  }
}

@Controller('platform')
@PlatformOnly()
export class CryptoPlatformController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** The USDT wallet as set now (null when USDT is not offered). */
  @Get('usdt-wallet')
  async wallet() {
    return { wallet: await currentUsdt(this.db) };
  }

  /**
   * Set the USDT wallet, or stop offering USDT with an empty address. A changed address becomes a new row and the
   * old one is switched off, so slips already sent keep pointing at the address they were paid into.
   */
  @Put('usdt-wallet')
  async setWallet(@CurrentUser() me: AuthUser, @Body() body: unknown, @Req() req: Request) {
    const b = parse(UsdtBody, body);
    const before = await currentUsdt(this.db);
    const note = b.note || null;
    let after: typeof before = null;
    if (!b.address) {
      await this.db.raw.cryptoWallet.updateMany({ where: { coin: 'USDT', isActive: true }, data: { isActive: false } });
    } else if (before && before.address === b.address && before.network === b.network) {
      after = await this.db.raw.cryptoWallet.update({ where: { id: before.id }, data: { note }, select: walletSelect });
    } else {
      after = await this.db.raw.$transaction(async (tx) => {
        await tx.cryptoWallet.updateMany({ where: { coin: 'USDT', isActive: true }, data: { isActive: false } });
        return tx.cryptoWallet.create({ data: { coin: 'USDT', network: b.network, address: b.address, note }, select: walletSelect });
      });
    }
    await this.audit.log({ actorUserId: me.id, action: 'platform.usdt_wallet_set', entityType: 'crypto_wallet', entityId: after?.id ?? before?.id, before, after, ip: req.ip });
    return { wallet: after };
  }

  /** The slips sent for an invoice, newest first (Pending payments shows them next to the confirm buttons). */
  @Get('invoices/:id/slips')
  slips(@Param('id') id: string) {
    return this.db.raw.invoiceSlip.findMany({ where: { invoiceId: parse(uuid, id) }, orderBy: { createdAt: 'desc' }, select: slipMeta });
  }

  /** The latest slip on an invoice, to open from Pending payments. */
  @Get('invoices/:id/slip')
  async latestSlip(@Param('id') id: string, @Res() res: Response) {
    const slip = await this.db.raw.invoiceSlip.findFirst({ where: { invoiceId: parse(uuid, id) }, orderBy: { createdAt: 'desc' }, select: { fileName: true, contentType: true, data: true } });
    if (!slip) throw notFound('Slip');
    sendSlip(res, slip);
  }

  @Get('slips/:id')
  async slipFile(@Param('id') id: string, @Res() res: Response) {
    const slip = await this.db.raw.invoiceSlip.findUnique({ where: { id: parse(uuid, id) }, select: { fileName: true, contentType: true, data: true } });
    if (!slip) throw notFound('Slip');
    sendSlip(res, slip);
  }
}
