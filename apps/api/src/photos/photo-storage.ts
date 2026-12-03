import { HttpStatus, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { ApiError } from '../common/http.js';

// Where repair photos are kept (owner's decision 2026-12-04: Supabase Storage, not the database).
// SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set: a private Supabase Storage bucket (SUPABASE_PHOTO_BUCKET, default
// "job-photos"), created on first use. Pictures are only ever sent through the API, after its permission checks.
// Not set: a local folder (PHOTO_DIR, default ./uploads/job-photos) in development; refused in production.

const log = new Logger('PhotoStorage');
const bucket = () => process.env.SUPABASE_PHOTO_BUCKET ?? 'job-photos';
const supabase = () => {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
};
const localDir = () => resolve(process.env.PHOTO_DIR ?? 'uploads/job-photos');

export const notSetUp = () =>
  new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'PHOTOS_NOT_SET_UP', 'Photo storage is not set up yet. Ask the platform owner to finish the setup');

/** True when photos can be saved here (Supabase configured, or development). */
export const photosReady = () => !!supabase() || process.env.NODE_ENV !== 'production';

let bucketReady: Promise<void> | null = null;
/** Make the private bucket if it is not there yet (once per process). */
function ensureBucket(sb: { url: string; key: string }) {
  bucketReady ??= (async () => {
    const r = await fetch(`${sb.url}/storage/v1/bucket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sb.key}`, apikey: sb.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: bucket(), name: bucket(), public: false }),
    });
    // 409 / "already exists" is fine; anything else is logged and the upload itself reports the problem.
    if (!r.ok && r.status !== 409) {
      const t = await r.text();
      if (!/already exists|Duplicate/i.test(t)) log.warn(`Could not create bucket ${bucket()}: ${r.status} ${t.slice(0, 200)}`);
    }
  })().catch((e) => {
    bucketReady = null;
    throw e;
  });
  return bucketReady;
}

const objectUrl = (sb: { url: string }, key: string) => `${sb.url}/storage/v1/object/${bucket()}/${key.split('/').map(encodeURIComponent).join('/')}`;
/** Keys are made by the API only (company/job/uuid.ext); this keeps a bad one from leaving the folder. */
const safeKey = (key: string) => {
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(key)) throw new Error(`Bad photo key ${key}`);
  return key;
};

export async function putPhoto(key: string, data: Buffer, contentType: string) {
  safeKey(key);
  const sb = supabase();
  if (sb) {
    await ensureBucket(sb);
    const r = await fetch(objectUrl(sb, key), {
      method: 'POST',
      headers: { Authorization: `Bearer ${sb.key}`, apikey: sb.key, 'Content-Type': contentType, 'x-upsert': 'false' },
      body: new Uint8Array(data),
    });
    if (!r.ok) {
      log.error(`Upload ${key} failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'PHOTO_UPLOAD_FAILED', 'The photo could not be saved. Try again');
    }
    return;
  }
  if (process.env.NODE_ENV === 'production') throw notSetUp();
  const file = join(localDir(), key);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}

export async function getPhoto(key: string): Promise<Buffer | null> {
  safeKey(key);
  const sb = supabase();
  if (sb) {
    const r = await fetch(objectUrl(sb, key), { headers: { Authorization: `Bearer ${sb.key}`, apikey: sb.key } });
    if (r.status === 404 || r.status === 400) return null;
    if (!r.ok) throw new ApiError(HttpStatus.BAD_GATEWAY, 'PHOTO_READ_FAILED', 'The photo could not be loaded. Try again');
    return Buffer.from(await r.arrayBuffer());
  }
  if (process.env.NODE_ENV === 'production') throw notSetUp();
  return readFile(join(localDir(), key)).catch(() => null);
}

/** Best effort: a file left behind costs a little space, never shows (its row is gone). */
export async function deletePhoto(key: string) {
  try {
    safeKey(key);
    const sb = supabase();
    if (sb) {
      await fetch(`${sb.url}/storage/v1/object/${bucket()}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sb.key}`, apikey: sb.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [key] }),
      });
      return;
    }
    await rm(join(localDir(), key), { force: true });
  } catch (e) {
    log.warn(`Could not delete photo ${key}: ${String(e)}`);
  }
}
