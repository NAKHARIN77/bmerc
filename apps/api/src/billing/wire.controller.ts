import { Body, Controller, Get, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError, conflict, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { AllowSuspended, CurrentUser, PlatformOnly, Roles } from '../auth/decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { MAX_SLIP_BYTES, sniff } from './crypto.controller.js';

// Wire transfer by hand (owner's decision 2026-12-04), like USDT: the platform owner sets one bank account; a
// company wires the invoice total in US dollars with the invoice number as reference and uploads its transfer slip;
// the invoice waits in Pending payments until the owner checks the bank and presses Money received (or Not received).
// The sender pays all transfer fees, so BMERC receives the full amount.

const text = (max: number) => z.string().trim().max(max);
const BankBody = z.object({
  accountName: text(200),
  bankName: text(200),
  // Empty account number = do not offer wire transfer.
  accountNumber: z.union([z.literal(''), text(64).min(4, 'Enter the account number or IBAN').regex(/^[A-Za-z0-9 -]+$/, 'An account number has only letters, numbers, spaces and dashes')]),
  swift: z.union([z.literal(''), text(11).regex(/^[A-Za-z]{6}[A-Za-z0-9]{2}([A-Za-z0-9]{3})?$/, 'A SWIFT / BIC code has 8 or 11 letters and numbers')]),
  bankAddress: text(300).nullable().optional(),
  note: text(300).nullable().optional(),
});

const SlipBody = z.object({
  bankAccountId: z.uuid({ error: 'The bank details changed. Reload the page' }),
  reference: text(100).optional(),
  fileName: z.string().trim().min(1).max(200),
  /** The file, base64 encoded. */
  data: z.string().min(1),
});

const bankSelect = { id: true, accountName: true, bankName: true, accountNumber: true, swift: true, bankAddress: true, note: true, isActive: true } as const;

/** The bank account offered now, or null. */
const currentBank = (db: DbService) => db.raw.bankAccount.findFirst({ where: { isActive: true }, orderBy: { updatedAt: 'desc' }, select: bankSelect });

@Controller('billing')
@Roles('company_admin')
@AllowSuspended()
export class WireBillingController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** Where to wire the money, or null when the platform owner has not set an account (wire transfer is then not offered). */
  @Get('bank-account')
  async bank() {
    return { bank: await currentBank(this.db) };
  }

  /** The company wired the money and attaches the slip. The invoice stays open until the platform owner confirms it. */
  @Post('invoices/:id/wire-slip')
  async uploadSlip(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(SlipBody, body);
    const companyId = me.companyId!;
    const data = Buffer.from(b.data, 'base64');
    if (data.length === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'SLIP_EMPTY', 'The file is empty');
    if (data.length > MAX_SLIP_BYTES) throw new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, 'SLIP_TOO_LARGE', 'The file is too large. Use a picture or PDF under 4 MB');
    const contentType = sniff(data);
    if (!contentType) throw new ApiError(HttpStatus.BAD_REQUEST, 'SLIP_TYPE', 'Attach a picture (JPG, PNG, WebP) or a PDF of the transfer');

    // An account the owner replaced while the company was paying is refused: the page shows the current one again.
    const bank = await this.db.raw.bankAccount.findFirst({ where: { id: b.bankAccountId, isActive: true }, select: bankSelect });
    if (!bank) throw notFound('Bank account');
    const inv = await this.db.raw.invoice.findFirst({ where: { id: parse(uuid, id), companyId }, select: { id: true, status: true, number: true } });
    if (!inv) throw notFound('Invoice');
    if (inv.status !== 'open') throw conflict('INVOICE_NOT_OPEN', 'This invoice is already settled');

    const ref = `Wire transfer (${bank.bankName})${b.reference ? ` · Ref ${b.reference}` : ''}`;
    const slip = await this.db.raw.$transaction(async (tx) => {
      const s = await tx.invoiceSlip.create({
        data: {
          invoiceId: inv.id, companyId, coin: 'WIRE', network: bank.bankName, address: bank.accountNumber, txid: b.reference || null,
          fileName: b.fileName, contentType, sizeBytes: data.length, data, uploadedById: me.id,
        },
        select: { id: true, createdAt: true },
      });
      // Reported: the invoice shows "Payment reported" and goes to Pending payments → To confirm.
      const done = await tx.invoice.updateMany({ where: { id: inv.id, status: 'open' }, data: { slipUrl: `slip:${s.id}`, slipUploadedAt: new Date(), paymentRef: ref } });
      if (!done.count) throw conflict('INVOICE_NOT_OPEN', 'This invoice is already settled');
      return s;
    });
    await this.audit.log({ companyId, actorUserId: me.id, action: 'billing.wire_slip', entityType: 'invoice', entityId: inv.id, after: { slip: slip.id, bank: bank.bankName, reference: b.reference ?? null }, ip: req.ip });
    return slip;
  }
}

@Controller('platform')
@PlatformOnly()
export class WirePlatformController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  @Get('bank-account')
  async bank() {
    return { bank: await currentBank(this.db) };
  }

  /**
   * Set the bank account, or stop offering wire transfer with an empty account number. Changed details become a new
   * row and the old one is switched off, so slips already sent keep pointing at the account they were paid into.
   */
  @Put('bank-account')
  async setBank(@CurrentUser() me: AuthUser, @Body() body: unknown, @Req() req: Request) {
    const b = parse(BankBody, body);
    const before = await currentBank(this.db);
    let after: typeof before = null;
    if (!b.accountNumber) {
      await this.db.raw.bankAccount.updateMany({ where: { isActive: true }, data: { isActive: false } });
    } else {
      const missing = (['accountName', 'bankName', 'swift'] as const).filter((k) => !b[k]);
      if (missing.length) {
        throw new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Fill in the account name, bank name and SWIFT code', missing.map((k) => ({ path: [k], message: 'Required' })));
      }
      const data = {
        accountName: b.accountName, bankName: b.bankName, accountNumber: b.accountNumber.toUpperCase(), swift: b.swift.toUpperCase(),
        bankAddress: b.bankAddress || null, note: b.note || null,
      };
      after = await this.db.raw.$transaction(async (tx) => {
        await tx.bankAccount.updateMany({ where: { isActive: true }, data: { isActive: false } });
        return tx.bankAccount.create({ data, select: bankSelect });
      });
    }
    await this.audit.log({ actorUserId: me.id, action: 'platform.bank_account_set', entityType: 'bank_account', entityId: after?.id ?? before?.id, before, after, ip: req.ip });
    return { bank: after };
  }
}
