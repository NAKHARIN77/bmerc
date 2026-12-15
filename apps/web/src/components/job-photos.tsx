"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { fmtDateTime } from "@/lib/format";
import { shrinkImage, toBase64 } from "@/lib/image";
import type { JobPhoto, PhotoKind } from "@/lib/types";
import { Alert, Button, Card, Chip, FoldCard, Input, Select } from "@/components/ui";
import { Icon } from "@/components/icons";
import { PartOptionList, usePartOptions } from "@/components/assembly";

// Repair photos (owner's decision 2026-12-04): what is broken, what is being worked on, what was repaired.
// Seen by technicians, head technicians, site managers and the company admin; the API enforces it.

// As received and Packed (added 2026-12-10): the shop's proof of the device's state when it came in and how it left.
export const KINDS: Array<{ value: PhotoKind; label: string; hint: string; tone: "danger" | "warn" | "success" | "info" | "navy" }> = [
  { value: "received", label: "As received", hint: "How it arrived", tone: "info" },
  { value: "damage", label: "Damage", hint: "Where it is broken", tone: "danger" },
  { value: "in_progress", label: "In progress", hint: "Being repaired", tone: "warn" },
  { value: "repaired", label: "Repaired", hint: "What was repaired", tone: "success" },
  { value: "packed", label: "Packed", hint: "In the box to send back", tone: "navy" },
];
const KIND = Object.fromEntries(KINDS.map((k) => [k.value, k])) as Record<PhotoKind, (typeof KINDS)[number]>;
const PARTS = ["Hashboard 1", "Hashboard 2", "Hashboard 3", "Control board", "Power supply", "Cooling fans", "Whole miner"];

const KIND_STYLE: Record<PhotoKind, string> = {
  received: "bg-[#e7eefe] text-info ring-info",
  packed: "bg-soft text-navy ring-navy",
  damage: "bg-[#fde8e8] text-danger ring-danger",
  in_progress: "bg-[#fef3c7] text-warn ring-warn",
  repaired: "bg-[#d1fae5] text-success ring-success",
};

/** Thumbnails grouped by what they show; a click opens the photo full screen. */
export function PhotoGallery({ photos, onDelete, empty }: { photos: JobPhoto[]; onDelete?: (p: JobPhoto) => Promise<void>; empty?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  // The viewer walks through the photos in the same order they are shown (damage, in progress, repaired).
  const ordered = KINDS.flatMap((k) => photos.filter((p) => p.kind === k.value));
  if (!photos.length) return empty ? <p className="text-sm text-muted">{empty}</p> : null;
  return (
    <>
      <div className="flex flex-col gap-4">
        {KINDS.map((k) => {
          const list = ordered.filter((p) => p.kind === k.value);
          if (!list.length) return null;
          return (
            <div key={k.value}>
              <div className="mb-2 flex items-center gap-2">
                <Chip tone={k.tone}>{k.label}</Chip>
                <span className="text-xs text-muted">
                  {list.length} photo{list.length === 1 ? "" : "s"} · {k.hint}
                </span>
              </div>
              <div className="flex flex-wrap gap-2.5">
                {list.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setOpen(ordered.indexOf(p))}
                    className="group relative h-24 w-24 overflow-hidden rounded-lg bg-field ring-offset-2 hover:ring-2 hover:ring-info sm:h-28 sm:w-28"
                    aria-label={`Open photo: ${k.label}${p.component ? `, ${p.component}` : ""}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- served by the API after a permission check */}
                    <img src={p.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                    {p.component && <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white">{p.component}</span>}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {open !== null && ordered[open] && (
        <PhotoViewer
          photos={ordered}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          onDelete={
            onDelete &&
            (async (p) => {
              await onDelete(p);
              setOpen(null);
            })
          }
        />
      )}
    </>
  );
}

/** Full-screen photo with its details. Arrow keys or the side buttons move between photos; Esc closes. */
function PhotoViewer({ photos, index, onIndex, onClose, onDelete }: {
  photos: JobPhoto[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  onDelete?: (p: JobPhoto) => Promise<void>;
}) {
  const p = photos[index];
  const [busy, setBusy] = useState(false);
  // Kept with the photo it is about, so moving to another photo hides it.
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const error = failed?.id === p.id ? failed.message : null;
  const go = useCallback((d: number) => onIndex((index + d + photos.length) % photos.length), [index, onIndex, photos.length]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
    };
  }, [go, onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-50 flex flex-col bg-black/90" onClick={onClose}>
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-white" onClick={(e) => e.stopPropagation()}>
        <span className="text-sm">
          {index + 1} / {photos.length}
        </span>
        <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-white/10" aria-label="Close">
          <Icon name="close" size={22} />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2">
        {photos.length > 1 && (
          <button type="button" onClick={(e) => (e.stopPropagation(), go(-1))} className="absolute left-2 z-10 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25" aria-label="Previous photo">
            <Icon name="chevronLeft" size={26} />
          </button>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element -- served by the API after a permission check */}
        <img src={p.url} alt={p.caption ?? KIND[p.kind].label} className="max-h-full max-w-full object-contain" onClick={(e) => e.stopPropagation()} />
        {photos.length > 1 && (
          <button type="button" onClick={(e) => (e.stopPropagation(), go(1))} className="absolute right-2 z-10 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25" aria-label="Next photo">
            <Icon name="chevronRight" size={26} />
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 bg-black/60 px-4 py-3 text-white" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${KIND_STYLE[p.kind]}`}>{KIND[p.kind].label}</span>
            {p.component && <b className="text-sm">{p.component}</b>}
          </div>
          {p.caption && <div className="mt-1 text-sm">{p.caption}</div>}
          <div className="mt-1 text-xs text-white/70">
            {fmtDateTime(p.createdAt)}
            {p.by ? ` · ${p.by}` : ""}
          </div>
          {error && <div className="mt-1 text-xs text-[#fca5a5]">{error}</div>}
        </div>
        <div className="flex gap-2">
          <a href={p.url} target="_blank" rel="noopener" className="inline-flex h-9 items-center rounded-lg bg-white/15 px-3 text-sm font-semibold hover:bg-white/25">
            Open original
          </a>
          {onDelete && p.canDelete && (
            <Button
              variant="danger"
              className="h-9"
              busy={busy}
              onClick={async () => {
                if (!window.confirm("Remove this photo? The job history keeps a note that it was removed.")) return;
                setBusy(true);
                setFailed(null);
                try {
                  await onDelete(p);
                } catch (e) {
                  setFailed({ id: p.id, message: errorMessage(e) });
                } finally {
                  setBusy(false);
                }
              }}
            >
              Remove photo
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

interface PhotoList {
  photos: JobPhoto[];
  canAdd: boolean;
  /** False when the live site has no photo storage set up yet. */
  ready: boolean;
  max: number;
}

/**
 * Photos on one job: take or attach new ones (whoever works on the job) and look at them.
 * With `fold` the card opens short on a long page: closed until there are photos, unless `startOpen`.
 */
export function JobPhotosCard({
  jobId,
  job,
  className,
  fold,
  startOpen,
}: {
  jobId: string;
  /** The job, when the page has it: the part list then starts with the parts entered at intake, with serials. */
  job?: { id: string; device: { kind: string; serialNo: string } };
  className?: string;
  fold?: boolean;
  startOpen?: boolean;
}) {
  const partOpts = usePartOptions(job, PARTS);
  const list = useApi<PhotoList>(`/jobs/${jobId}/photos`);
  const [open, setOpen] = useState<boolean | null>(null);
  const [kind, setKind] = useState<PhotoKind>("damage");
  const [component, setComponent] = useState("");
  const [caption, setCaption] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  if (list.error) {
    // Stock keepers and others without photo rights get 403: no card at all.
    return null;
  }
  const d = list.data;
  const left = d ? d.max - d.photos.length : 0;

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!files.length) return;
    setError(null);
    const take = files.slice(0, Math.max(0, left));
    if (take.length < files.length) setError(`A job can have at most ${d?.max} photos. ${files.length - take.length} were not added.`);
    let done = 0;
    try {
      for (const f of take) {
        if (!f.type.startsWith("image/")) throw new Error(`${f.name} is not a picture`);
        setProgress(`Uploading ${done + 1} of ${take.length}…`);
        const blob = await shrinkImage(f, 1600, 400 * 1024);
        await api(`/jobs/${jobId}/photos`, { method: "POST", body: { kind, component: component || null, caption: caption.trim() || null, data: await toBase64(blob) } });
        done++;
      }
      setCaption("");
    } catch (err) {
      setError(`${done ? `${done} added. ` : ""}${errorMessage(err)}`);
    } finally {
      setProgress(null);
      list.reload();
    }
  }

  const hint = "Where it is broken, what is being repaired, and what was repaired. Click a photo to see it full size.";
  const body = (
    <>
      {d?.canAdd && (
        <div className="mt-4 rounded-lg bg-field p-4">
          {!d.ready ? (
            <Alert tone="warn">Photo storage is not set up yet. Ask the platform owner to finish the setup.</Alert>
          ) : (
            <>
              <div className="mb-1.5 text-xs font-semibold text-muted">1. What does the photo show?</div>
              <div role="radiogroup" aria-label="What the photo shows" className="flex flex-wrap gap-2">
                {KINDS.map((k) => (
                  <button
                    key={k.value}
                    type="button"
                    role="radio"
                    aria-checked={kind === k.value}
                    onClick={() => setKind(k.value)}
                    className={`h-10 rounded-lg px-4 text-sm font-semibold transition-colors ${kind === k.value ? `${KIND_STYLE[k.value]} ring-2` : "bg-white text-navy hover:bg-soft"}`}
                  >
                    {k.label}
                    <span className="ml-1.5 hidden font-normal opacity-80 sm:inline">· {k.hint}</span>
                  </button>
                ))}
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-[220px_1fr]">
                <div>
                  <label htmlFor="photo-part" className="mb-1.5 block text-xs font-semibold text-muted">
                    2. Which part? (optional)
                  </label>
                  <Select id="photo-part" className="bg-white" value={component} onChange={(e) => setComponent(e.target.value)}>
                    <option value="">Not specified</option>
                    <PartOptionList {...partOpts} />
                  </Select>
                </div>
                <div>
                  <label htmlFor="photo-caption" className="mb-1.5 block text-xs font-semibold text-muted">
                    3. Short note (optional)
                  </label>
                  <Input id="photo-caption" className="bg-white" maxLength={300} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="e.g. Burnt chip near domain 12" />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={upload} />
                <input ref={picker} type="file" accept="image/*" multiple className="hidden" onChange={upload} />
                <Button icon="camera" busy={!!progress} disabled={left <= 0} onClick={() => camera.current?.click()}>
                  Take photo
                </Button>
                <Button variant="secondary" icon="image" disabled={!!progress || left <= 0} onClick={() => picker.current?.click()}>
                  Upload photos
                </Button>
                {progress && <span className="text-sm text-muted">{progress}</span>}
                {left <= 0 && <span className="text-sm text-muted">This job has the most photos it can have.</span>}
              </div>
            </>
          )}
          {error && (
            <div className="mt-3">
              <Alert>{error}</Alert>
            </div>
          )}
        </div>
      )}

      <div className="mt-4">
        {!d ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : (
          <PhotoGallery
            photos={d.photos}
            empty="No photos yet."
            onDelete={async (p) => {
              await api(`/jobs/${jobId}/photos/${p.id}`, { method: "DELETE" });
              list.reload();
            }}
          />
        )}
      </div>
    </>
  );

  if (fold) {
    return (
      <FoldCard
        className={className ?? "mt-4"}
        title="Repair photos"
        summary={d ? (d.photos.length ? `${d.photos.length} of ${d.max}` : "None yet") : undefined}
        open={open ?? (!!startOpen || (d?.photos.length ?? 0) > 0)}
        onToggle={setOpen}
      >
        <p className="text-sm text-muted">{hint}</p>
        {body}
      </FoldCard>
    );
  }
  return (
    <Card className={className ?? "mt-4"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <b className="text-base">Repair photos</b>
          <p className="mt-1 text-sm text-muted">{hint}</p>
        </div>
        {d && (
          <span className="text-xs text-muted">
            {d.photos.length} / {d.max} photos
          </span>
        )}
      </div>
      {body}
    </Card>
  );
}
