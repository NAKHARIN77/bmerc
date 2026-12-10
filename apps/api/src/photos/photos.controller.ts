import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError, conflict, forbidden, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { jobScope } from '../auth/scope.js';
import type { TenantTx } from '../prisma/tenant.js';
import { canWork } from '../jobs/permissions.js';
import { deletePhoto, getPhoto, photosReady, putPhoto } from './photo-storage.js';

// Repair photos (owner's decision 2026-12-04). Who sees them: technicians, head technicians, site managers and the
// company admin; not stock keepers, customers or the platform owner. Any of those roles may look at the photos of
// earlier repairs on a device (device history / QR scan), so the next technician sees what was done before.

export const PHOTO_ROLES = ['company_admin', 'site_manager', 'head_technician', 'technician'] as const;
export const PHOTO_KINDS = ['received', 'damage', 'in_progress', 'repaired', 'packed'] as const;
export const KIND_LABEL: Record<(typeof PHOTO_KINDS)[number], string> = { received: 'As received', damage: 'Damage', in_progress: 'In progress', repaired: 'Repaired', packed: 'Packed' };
export const MAX_PHOTOS_PER_JOB = 20;
/** Largest photo accepted after decoding. The page shrinks photos to about 300 kB before sending them. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

const AddBody = z.object({
  kind: z.enum(PHOTO_KINDS, { error: 'Choose what the photo shows' }),
  component: z.string().trim().max(60).nullable().optional(),
  caption: z.string().trim().max(300).nullable().optional(),
  /** The picture, base64 encoded. */
  data: z.string().min(1),
});

function sniff(buf: Buffer): { type: string; ext: string } | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: 'image/png', ext: 'png' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { type: 'image/jpeg', ext: 'jpg' };
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { type: 'image/webp', ext: 'webp' };
  return null;
}

const OPEN = ['todo', 'in_repair', 'waiting_parts'];
const photoSelect = { id: true, kind: true, component: true, caption: true, sizeBytes: true, uploadedById: true, createdAt: true } as const;
type Row = { id: string; kind: string; component: string | null; caption: string | null; sizeBytes: number; uploadedById: string; createdAt: Date };

/** Add names, the file link and whether this user may remove each photo. */
type UserReader = { user: { findMany(args: { where: { id: { in: string[] } }; select: { id: true; fullName: true } }): PromiseLike<Array<{ id: string; fullName: string }>> } };
export async function shapePhotos(tx: UserReader, me: AuthUser, rows: Row[], job: { status: string } | null) {
  const ids = [...new Set(rows.map((r) => r.uploadedById))];
  const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.fullName]));
  return rows.map(({ uploadedById, ...r }) => ({
    ...r,
    url: `/api/v1/job-photos/${r.id}/file`,
    by: name.get(uploadedById) ?? null,
    canDelete: !!job && canDeletePhoto(me, job.status, uploadedById),
  }));
}

/** The company admin until the device goes back; whoever took it while the job is still open. */
export const canDeletePhoto = (me: AuthUser, status: string, uploadedById: string) =>
  status !== 'dispatched' && (me.role === 'company_admin' || (uploadedById === me.id && OPEN.includes(status)));

@Controller()
export class PhotosController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  @Roles(...PHOTO_ROLES)
  @Get('jobs/:id/photos')
  async list(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    return this.db.tenantTx(me, async (tx) => {
      const job = await tx.job.findFirst({ where: { AND: [{ id: parse(uuid, id) }, jobScope(me)] }, select: { id: true, status: true, assigneeId: true, siteId: true } });
      if (!job) throw notFound('Job');
      const rows = await tx.jobPhoto.findMany({ where: { jobId: job.id }, orderBy: { createdAt: 'asc' }, select: photoSelect });
      return {
        photos: await shapePhotos(tx, me, rows, job),
        canAdd: job.status !== 'dispatched' && canWork(me, job) && !(me.role === 'technician' && job.assigneeId !== me.id),
        ready: photosReady(),
        max: MAX_PHOTOS_PER_JOB,
      };
    });
  }

  @Roles(...PHOTO_ROLES)
  @Post('jobs/:id/photos')
  async add(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(AddBody, body);
    const data = Buffer.from(b.data, 'base64');
    if (data.length === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'PHOTO_EMPTY', 'The photo is empty');
    if (data.length > MAX_PHOTO_BYTES) throw new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, 'PHOTO_TOO_LARGE', 'The photo is too large. Use one under 4 MB');
    const kind = sniff(data);
    if (!kind) throw new ApiError(HttpStatus.BAD_REQUEST, 'PHOTO_TYPE', 'Attach a picture (JPG, PNG or WebP)');

    // Check first, so nothing is stored for a job this user may not touch.
    const job = await this.db.tenantTx(me, (tx) => this.writableJob(tx, me, id));
    const photoId = randomUUID();
    const key = `${me.companyId}/${job.id}/${photoId}.${kind.ext}`;
    await putPhoto(key, data, kind.type);
    try {
      const row = await this.db.tenantTx(me, async (tx) => {
        const j = await this.writableJob(tx, me, id);
        if ((await tx.jobPhoto.count({ where: { jobId: j.id } })) >= MAX_PHOTOS_PER_JOB) {
          throw conflict('PHOTO_LIMIT', `A job can have at most ${MAX_PHOTOS_PER_JOB} photos`);
        }
        const p = await tx.jobPhoto.create({
          data: {
            id: photoId, companyId: me.companyId!, jobId: j.id, kind: b.kind, component: b.component || null, caption: b.caption || null,
            storageKey: key, contentType: kind.type, sizeBytes: data.length, uploadedById: me.id,
          },
          select: photoSelect,
        });
        const what = [KIND_LABEL[b.kind], b.component].filter(Boolean).join(' · ');
        await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: j.id, fromStatus: j.status, toStatus: j.status, actorId: me.id, note: `Photo added: ${what}${b.caption ? ` (${b.caption})` : ''}` } });
        return (await shapePhotos(tx, me, [p], j))[0];
      });
      await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'job.photo_added', entityType: 'job', entityId: job.id, after: { photo: photoId, kind: b.kind, component: b.component ?? null }, ip: req.ip });
      return row;
    } catch (e) {
      await deletePhoto(key);
      throw e;
    }
  }

  @Roles(...PHOTO_ROLES)
  @Delete('jobs/:id/photos/:photoId')
  @HttpCode(204)
  async remove(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('photoId') photoId: string, @Req() req: Request) {
    const out = await this.db.tenantTx(me, async (tx) => {
      const jobId = parse(uuid, id);
      await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
      const job = await tx.job.findFirst({ where: { AND: [{ id: jobId }, jobScope(me)] }, select: { id: true, status: true } });
      if (!job) throw notFound('Job');
      const p = await tx.jobPhoto.findFirst({ where: { id: parse(uuid, photoId), jobId: job.id }, select: { id: true, kind: true, component: true, storageKey: true, uploadedById: true } });
      if (!p) throw notFound('Photo');
      if (!canDeletePhoto(me, job.status, p.uploadedById)) {
        throw forbidden(job.status === 'dispatched' ? 'The device has gone back to the customer, so its photos are kept' : 'Only the person who took this photo (while the job is open) or the company admin can remove it');
      }
      await tx.jobPhoto.delete({ where: { id: p.id } });
      const what = [KIND_LABEL[p.kind as keyof typeof KIND_LABEL] ?? p.kind, p.component].filter(Boolean).join(' · ');
      await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: job.status, actorId: me.id, note: `Photo removed: ${what}` } });
      return { job, p };
    });
    await deletePhoto(out.p.storageKey);
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'job.photo_removed', entityType: 'job', entityId: out.job.id, before: { photo: out.p.id, kind: out.p.kind }, ip: req.ip });
  }

  /**
   * The picture. Any photo role in the company may open it, as in device history (earlier repairs on the same
   * device). Row-level security keeps other companies out.
   */
  @Roles(...PHOTO_ROLES)
  @Get('job-photos/:photoId/file')
  async file(@CurrentUser() me: AuthUser, @Param('photoId') photoId: string, @Res() res: Response) {
    const p = await this.db.tenant(me).jobPhoto.findFirst({ where: { id: parse(uuid, photoId) }, select: { storageKey: true, contentType: true } });
    if (!p) throw notFound('Photo');
    const data = await getPhoto(p.storageKey);
    if (!data) throw notFound('Photo');
    res.setHeader('Content-Type', p.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    // A photo never changes (a new one gets a new id), so the browser may keep it for a day.
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.send(data);
  }

  /** The job, locked, if this user may add photos to it (same rule as the repair note). */
  private async writableJob(tx: TenantTx, me: AuthUser, id: string) {
    const jobId = parse(uuid, id);
    await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
    const job = await tx.job.findFirst({ where: { AND: [{ id: jobId }, jobScope(me)] }, select: { id: true, status: true, assigneeId: true, siteId: true } });
    if (!job) throw notFound('Job');
    if (job.status === 'dispatched') throw conflict('JOB_CLOSED', 'The device has gone back to the customer. Photos can no longer be added');
    if (!canWork(me, job) || (me.role === 'technician' && job.assigneeId !== me.id)) throw forbidden('You cannot add photos to this job');
    return job;
  }
}
