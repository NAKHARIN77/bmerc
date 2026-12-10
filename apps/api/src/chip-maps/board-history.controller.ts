import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { parse } from '../common/http.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';
import { jobScope } from '../auth/scope.js';

// Board repair history (owner's request 2026-12-10). Scan or type a board's serial number and see how often it was
// repaired here and how many chips were replaced, so the shop can decide whether it is still worth repairing.
// A repair is a job that has a chip map with this board serial, or a job on a device with this serial.
// Counts cover the whole company (a board may have been repaired at another site); job links open only for jobs
// the person may see.

const Query_ = z.object({
  serial: z.string().trim().min(1, 'Type or scan a serial number').max(120),
  excludeJob: z.uuid().optional(), // the job being worked on now: "before" means before this one
});

const replacedIn = (status: unknown) => Object.entries((status ?? {}) as Record<string, string>).filter(([, s]) => s === 'replaced').map(([n]) => Number(n));
const badIn = (status: unknown) => Object.entries((status ?? {}) as Record<string, string>).filter(([, s]) => s === 'bad').map(([n]) => Number(n));

@Controller('boards')
export class BoardHistoryController {
  constructor(private readonly db: DbService) {}

  @Roles(...COMPANY_ROLES)
  @Get('history')
  async history(@CurrentUser() me: AuthUser, @Query() query: unknown) {
    const q = parse(Query_, query);
    const serial = { equals: q.serial, mode: 'insensitive' as const };
    const db = this.db.tenant(me);
    const [maps, devices, company] = await Promise.all([
      db.jobChipMap.findMany({
        where: { boardSerialNo: serial, ...(q.excludeJob ? { jobId: { not: q.excludeJob } } : {}) },
        select: { jobId: true, label: true, taasDesignId: true, designName: true, chipStatus: true, updatedAt: true },
      }),
      db.device.findMany({ where: { serialNo: serial }, select: { id: true, kind: true, model: true, serialNo: true, qrCode: true } }),
      this.db.raw.company.findUniqueOrThrow({ where: { id: me.companyId! }, select: { boardWarnRepairs: true, boardWarnChips: true } }),
    ]);
    const jobIds = new Set(maps.map((m) => m.jobId));
    const deviceJobs = devices.length
      ? await db.job.findMany({ where: { deviceId: { in: devices.map((d) => d.id) }, ...(q.excludeJob ? { id: { not: q.excludeJob } } : {}) }, select: { id: true } })
      : [];
    for (const j of deviceJobs) jobIds.add(j.id);

    const jobs = jobIds.size
      ? await db.job.findMany({
          where: { id: { in: [...jobIds] } },
          select: { id: true, number: true, status: true, receivedAt: true, unrepairableReason: true, device: { select: { model: true, serialNo: true } } },
          orderBy: { receivedAt: 'desc' },
        })
      : [];
    const visible = new Set((await db.job.findMany({ where: { AND: [{ id: { in: [...jobIds] } }, jobScope(me)] }, select: { id: true } })).map((j) => j.id));

    const repairs = jobs.map((j) => {
      const mine = maps.filter((m) => m.jobId === j.id);
      const replaced = mine.flatMap((m) => replacedIn(m.chipStatus));
      return {
        jobId: j.id,
        number: j.number,
        status: j.status,
        receivedAt: j.receivedAt,
        device: j.device,
        rejectReason: j.unrepairableReason,
        canOpen: visible.has(j.id),
        chipsReplaced: replaced.length,
        maps: mine.map((m) => ({ label: m.label, designId: m.taasDesignId, designName: m.designName, replaced: replacedIn(m.chipStatus), bad: badIn(m.chipStatus) })),
      };
    });
    const chipsReplaced = repairs.reduce((n, r) => n + r.chipsReplaced, 0);

    // Items 3 and 4 of the 2026-12-09 feedback: a part tells which miners it has been in, newest first;
    // a whole miner tells what is inside it now.
    const ids = devices.map((d) => d.id);
    const [homes, inside] = ids.length
      ? await Promise.all([
          db.devicePart.findMany({
            where: { partId: { in: ids } },
            orderBy: { fittedAt: 'desc' },
            select: { slot: true, fittedAt: true, removedAt: true, parent: { select: { model: true, serialNo: true } } },
          }),
          db.devicePart.findMany({
            where: { parentId: { in: ids }, removedAt: null },
            select: { slot: true, fittedAt: true, part: { select: { kind: true, model: true, serialNo: true } } },
          }),
        ])
      : [[], []];
    const SLOT_ORDER = ['hb1', 'hb2', 'hb3', 'ctrl', 'psu'];
    const limits = { repairs: company.boardWarnRepairs, chips: company.boardWarnChips };
    return {
      serial: q.serial,
      repairs: repairs.length,
      chipsReplaced,
      lastAt: repairs[0]?.receivedAt ?? null,
      warn: repairs.length >= limits.repairs || chipsReplaced >= limits.chips,
      limits,
      devices: devices.map((d) => ({ id: d.id, kind: d.kind, model: d.model, serialNo: d.serialNo, qrCode: d.qrCode })),
      history: repairs,
      fittedIn: homes.map((h) => ({ minerModel: h.parent.model, minerSerial: h.parent.serialNo, slot: h.slot, from: h.fittedAt, to: h.removedAt })),
      parts: inside.sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)).map((p) => ({ slot: p.slot, kind: p.part.kind, model: p.part.model, serialNo: p.part.serialNo, since: p.fittedAt })),
    };
  }
}
