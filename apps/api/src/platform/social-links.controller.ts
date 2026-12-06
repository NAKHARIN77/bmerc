import { Body, Controller, Get, HttpStatus, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError, parse } from '../common/http.js';
import { CurrentUser, PlatformOnly, Public } from '../auth/decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { HINT, SOCIAL_NETWORKS, clean, toLink, type Network, type SocialLinks } from './social-links.js';

// Social links in the landing page footer (owner's request 2026-12-06): BMERC's own LINE, Facebook, Instagram and so
// on, set by the platform owner. Saved as full https links, so the page only ever opens what was checked here.

const Body_ = z.object(Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n, z.string().max(300).nullable().optional()])) as Record<Network, z.ZodOptional<z.ZodNullable<z.ZodString>>>);

@Controller()
export class PublicSocialLinksController {
  constructor(private readonly db: DbService) {}

  /** For the public landing page footer. */
  @Public()
  @Get('social-links')
  async get(): Promise<SocialLinks> {
    const row = await this.db.raw.platformSetting.findUnique({ where: { id: 'main' }, select: { socialLinks: true } });
    return clean(row?.socialLinks);
  }
}

@Controller('platform')
@PlatformOnly()
export class SocialLinksController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  @Get('social-links')
  async get(): Promise<SocialLinks> {
    const row = await this.db.raw.platformSetting.findUnique({ where: { id: 'main' }, select: { socialLinks: true } });
    return clean(row?.socialLinks);
  }

  @Put('social-links')
  async save(@CurrentUser() me: AuthUser, @Body() body: unknown, @Req() req: Request): Promise<SocialLinks> {
    const b = parse(Body_, body ?? {});
    const after: SocialLinks = {};
    const fields: Record<string, string> = {};
    for (const n of SOCIAL_NETWORKS) {
      const raw = b[n];
      if (!raw?.trim()) continue;
      const link = toLink(n, raw);
      if (link) after[n] = link;
      else fields[n] = HINT[n];
    }
    if (Object.keys(fields).length) {
      // Same shape as a validation error from parse(), so the form shows each message under its field.
      const issues = Object.entries(fields).map(([k, message]) => ({ code: 'custom', path: [k], message }));
      throw new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Some links are not valid', issues);
    }
    const before = await this.get();
    await this.db.raw.platformSetting.upsert({ where: { id: 'main' }, create: { id: 'main', socialLinks: after }, update: { socialLinks: after } });
    await this.audit.log({ actorUserId: me.id, action: 'platform.social_links_changed', entityType: 'platform_settings', entityId: 'main', before, after, ip: req.ip });
    return after;
  }
}
