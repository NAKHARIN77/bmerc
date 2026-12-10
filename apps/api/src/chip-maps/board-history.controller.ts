import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { parse } from '../common/http.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';
import { partHistory } from '../devices/part-history.js';

// Repair history by serial number (owner's requests 2026-12-10 and 2026-12-11). Scan or type the serial of any part
// (a whole miner, a hashboard, a control board or a PSU) and see every repair it had here in full: when, who, what
// was found and done, chip maps, tests and photos, whether it came in on its own or inside a miner. Counts cover the
// whole company (a part may have been repaired at another site); job links open only for jobs the person may see.

const Query_ = z.object({
  serial: z.string().trim().min(1, 'Type or scan a serial number').max(120),
  excludeJob: z.uuid().optional(), // the job being worked on now: "before" means before this one
});

@Controller('boards')
export class BoardHistoryController {
  constructor(private readonly db: DbService) {}

  @Roles(...COMPANY_ROLES)
  @Get('history')
  async history(@CurrentUser() me: AuthUser, @Query() query: unknown) {
    const q = parse(Query_, query);
    const devices = await this.db.tenant(me).device.findMany({
      where: { serialNo: { equals: q.serial, mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, kind: true, model: true, serialNo: true, qrCode: true, customer: { select: { id: true, name: true } } },
    });
    const h = await partHistory(this.db, me, { devices, serials: [q.serial], excludeJob: q.excludeJob });
    return { serial: q.serial, devices, ...h };
  }
}
