import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { json } from 'express';
import { AppModule } from './app.module.js';

export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  // The web app forwards /api/v1 to this server, so req.ip would always be the web server's address.
  // Trust X-Forwarded-For from these proxies (Express "trust proxy" syntax) so rate limits and audit IPs see the real client.
  // "true"/"false" and hop counts ("2") must reach Express as a boolean or number; anything else is a list of addresses.
  const trust = process.env.TRUST_PROXY ?? 'loopback';
  app.getHttpAdapter().getInstance().set('trust proxy', trust === 'true' ? true : trust === 'false' ? false : /^\d+$/.test(trust) ? Number(trust) : trust);
  app.use(cookieParser());
  // A crypto transfer slip or a repair photo (picture, base64) is larger than the default 100 kB body limit; only those routes get more.
  // Wrapped in a named function: Nest skips its own JSON parser when it finds a middleware named "jsonParser".
  const slipJson = json({ limit: '6mb' });
  app.use(/^\/api\/v1\/(billing\/invoices\/[^/]+\/(crypto|wire)-slip|jobs\/[^/]+\/photos)$/, function cryptoSlipBody(req: Parameters<typeof slipJson>[0], res: Parameters<typeof slipJson>[1], next: Parameters<typeof slipJson>[2]) {
    slipJson(req, res, next);
  });
  app.enableCors({ origin: process.env.WEB_ORIGIN?.split(',') ?? false, credentials: true });
}

async function bootstrap() {
  // rawBody: the Stripe webhook checks its signature against the exact bytes received.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  configureApp(app);
  await app.listen(process.env.PORT ?? process.env.API_PORT ?? 4000);
}

if (!process.env.VITEST) await bootstrap();
