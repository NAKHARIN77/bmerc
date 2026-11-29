import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { ApiError, notFound } from '../common/http.js';

// TAAS partner API: the hashboard layout catalog (board designs) used to draw chip maps.
// Read-only. The key, when TAAS asks for one, stays on the server (TAAS_API_KEY).
const BASE = (process.env.TAAS_API_URL ?? 'https://backend-production-1b32.up.railway.app/api/partner/v1').replace(/\/+$/, '');
const TTL_MS = 5 * 60_000;

const Summary = z.object({
  id: z.string(),
  name: z.string(),
  manufacturer: z.string().nullable(),
  asicModel: z.string().nullable(),
  chipCount: z.number(),
  tempSensorCount: z.number(),
  version: z.number(),
  updatedAt: z.string(),
});
const Detail = Summary.extend({
  description: z.string().nullable(),
  grid: z.object({ cols: z.number().int().min(0).max(200), rows: z.number().int().min(0).max(200) }),
  chips: z.array(z.object({ num: z.number().int(), col: z.number().int(), row: z.number().int() })).max(2000),
  tempSensors: z.array(z.object({ index: z.number().int(), col: z.number().int(), row: z.number().int(), type: z.string().nullable(), chipNum: z.number().int().nullable() })).max(200),
});
export type BoardDesignSummary = z.infer<typeof Summary>;
export type BoardDesign = z.infer<typeof Detail>;

const cache = new Map<string, { at: number; value: unknown }>();
const unavailable = () => new ApiError(HttpStatus.BAD_GATEWAY, 'TAAS_UNAVAILABLE', 'The TAAS board catalog could not be reached. Try again in a minute.');

async function get<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { Accept: 'application/json', ...(process.env.TAAS_API_KEY ? { 'X-API-Key': process.env.TAAS_API_KEY } : {}) },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw unavailable();
  }
  if (res.status === 404) return null;
  if (!res.ok) throw unavailable();
  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw unavailable();
  cache.set(path, { at: Date.now(), value: parsed.data });
  return parsed.data;
}

export async function listBoardDesigns(q: { q?: string; asicModel?: string }): Promise<BoardDesignSummary[]> {
  const qs = new URLSearchParams();
  if (q.q) qs.set('q', q.q);
  if (q.asicModel) qs.set('asicModel', q.asicModel);
  const s = qs.toString();
  return (await get(`/board-designs${s ? `?${s}` : ''}`, z.array(Summary))) ?? [];
}

export async function getBoardDesign(id: string): Promise<BoardDesign> {
  const d = await get(`/board-designs/${encodeURIComponent(id)}`, Detail);
  if (!d) throw notFound('Board design');
  return d;
}
