import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { ApiError, parse } from '../common/http.js';
import { RateLimiter } from '../common/rate-limit.js';
import { TrackingService } from './tracking.service.js';

const Token = z.string().regex(/^[A-Za-z0-9_-]{20,64}$/, 'Not a tracking link');
// A customer reloads the page now and then; guessing tokens needs far more tries than this allows.
const perIp = new RateLimiter(60, 60_000);

/** The customer's tracking page (no login). */
@Controller('track')
export class TrackingController {
  constructor(private readonly tracking: TrackingService) {}

  @Public()
  @Get(':token')
  page(@Param('token') token: string, @Req() req: Request) {
    const ip = req.ip ?? 'unknown';
    if (perIp.blocked(ip)) throw new ApiError(429, 'RATE_LIMITED', 'Too many requests. Wait a minute and try again');
    perIp.hit(ip);
    return this.tracking.page(parse(Token, token));
  }
}
