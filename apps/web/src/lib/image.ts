"use client";

/**
 * Phone photos are several MB: redraw them at most `maxSide` px on the long side as JPEG, which keeps them sharp
 * enough to read a chip or a slip at a few hundred kB. Small files and non-images are sent as they are.
 */
export async function shrinkImage(file: File, maxSide = 1600, skipBelow = 600 * 1024): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.size < skipBelow) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), "image/jpeg", 0.85));
}

export async function toBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
