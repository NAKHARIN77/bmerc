"use client";

import jsQR from "jsqr";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, ButtonLink, Card, Field, Input, PageHeader } from "@/components/ui";
import { useSession } from "@/lib/session";

const CODE = /BMERC-[A-Z0-9]{4,16}/i;
/** A factory label: the serial printed as a barcode (or a QR that is not ours). One line, up to 120 characters. */
const SERIAL = /^[!-~][ -~]{1,118}[!-~]$/;

/**
 * Factory labels on miners and hashboards are mostly 1D barcodes (Code 128), some Data Matrix. jsQR reads only QR,
 * so ZXing (loaded on first use) reads the rest. Returns a decoder for a canvas frame, or null when nothing is found.
 */
async function barcodeReader() {
  const Z = await import("@zxing/library");
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
    Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.CODE_93, Z.BarcodeFormat.ITF,
    Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.DATA_MATRIX, Z.BarcodeFormat.QR_CODE,
  ]);
  const reader = new Z.MultiFormatReader();
  reader.setHints(hints);
  return (canvas: HTMLCanvasElement) => {
    try {
      return reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)))).getText();
    } catch {
      return null; // no barcode in this frame
    }
  };
}

/**
 * Scan the BMERC QR label (camera) or type the code, then open the device history. A factory barcode or a typed
 * serial number opens the board repair history for that serial instead (owner's request 2026-12-10).
 */
export function ScanPage() {
  const router = useRouter();
  const { can } = useSession();
  const fromUrl = useSearchParams().get("code");
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<"starting" | "on" | "off">("starting");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const looking = useRef(false);
  // Bumped to start the camera again: the "Restart camera" button, or coming back to a page the browser kept.
  const [attempt, setAttempt] = useState(0);

  /**
   * Opens the device straight away: the history page finds it by its code in one request (on a slow connection
   * that is one wait instead of two). True when the page is moving on; false lets the camera keep scanning.
   */
  const lookUp = useCallback(
    async (raw: string, replace = false): Promise<boolean> => {
      const code = raw.match(CODE)?.[0]?.toUpperCase();
      const serial = raw.trim();
      if (!code && !SERIAL.test(serial)) {
        setError("Scan a BMERC label (BMERC-7K3QX9MD) or a serial number barcode, or type the serial.");
        return false;
      }
      if (!code) {
        if (looking.current) return false;
        looking.current = true;
        setBusy(true);
        setError(null);
        const to = `/devices/serial/${encodeURIComponent(serial)}`;
        if (replace) router.replace(to);
        else router.push(to);
        return true;
      }
      if (looking.current) return false;
      looking.current = true;
      setBusy(true);
      setError(null);
      // push (not replace) so Back returns here and the camera starts again for the next label.
      if (replace) router.replace(`/devices/qr/${code}`);
      else router.push(`/devices/qr/${code}`);
      return true;
    },
    [router],
  );

  // Opened from a phone camera: the label's URL carries the code.
  useEffect(() => {
    if (!fromUrl) return;
    const t = setTimeout(() => void lookUp(fromUrl, true), 0);
    return () => clearTimeout(t);
  }, [fromUrl, lookUp]);

  useEffect(() => {
    if (fromUrl) return;
    let stream: MediaStream | null = null;
    let frame = 0;
    let stopped = false;
    let missed = "";
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let barcode: ((c: HTMLCanvasElement) => string | null) | null = null;
    let n = 0;
    void barcodeReader().then((r) => (barcode = r), () => undefined);

    const tick = () => {
      const v = video.current;
      if (stopped || !v || !ctx) return;
      if (v.readyState >= 2 && v.videoWidth) {
        // A smaller frame decodes faster and is plenty for a label held up to the camera.
        const scale = Math.min(1, 640 / v.videoWidth);
        canvas.width = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        // Our QR first (fast); every third frame also try factory barcodes, which take longer to decode.
        const qr = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" })?.data ?? null;
        const text = qr && CODE.test(qr) ? qr : (n++ % 3 === 0 && barcode?.(canvas)) || qr;
        if (text && (CODE.test(text) || SERIAL.test(text.trim())) && text !== missed) {
          // Pause while looking it up; on a miss (unknown or another company's label) keep scanning, and ignore
          // that same label for a moment so the error stays readable.
          void lookUp(text).then((leaving) => {
            if (leaving || stopped) return;
            missed = text;
            setTimeout(() => (missed = ""), 3000);
            frame = requestAnimationFrame(tick);
          });
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };

    looking.current = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera API");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        setBusy(false);
        setCamera("on");
        frame = requestAnimationFrame(tick);
      } catch {
        if (!stopped) setCamera("off");
      }
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [fromUrl, lookUp, attempt]);

  // Phones may keep this page in memory and show it again with the camera already stopped (Back button, or
  // switching apps). Start it again when the page comes back.
  useEffect(() => {
    if (fromUrl) return;
    const again = () => {
      const live = (video.current?.srcObject as MediaStream | null)?.getVideoTracks().some((t) => t.readyState === "live");
      if (!live) {
        setCamera("starting");
        setAttempt((n) => n + 1);
      }
    };
    const onShow = (e: PageTransitionEvent) => e.persisted && again();
    const onVisible = () => document.visibilityState === "visible" && again();
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fromUrl]);

  return (
    <>
      <PageHeader
        title="Scan"
        subtitle="Scan the BMERC QR label for the device's history, or the factory serial barcode for the board's repair history"
        actions={
          can("technician", "head_technician") && (
            <ButtonLink href="/board" variant="secondary">
              Back to board
            </ButtonLink>
          )
        }
      />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Card className="text-center">
          <div className="relative mb-4 flex h-[280px] items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-info bg-[#0b1a2c] text-muted">
            <video ref={video} muted playsInline className={`h-full w-full object-cover ${camera === "on" ? "" : "hidden"}`} />
            {camera !== "on" && (
              <span className="px-6 text-[#c9d6e5]">
                {fromUrl ? "Looking up the device…" : camera === "starting" ? "Starting camera…" : "Camera not available. Allow camera access, or type the code."}
              </span>
            )}
            {camera === "on" && <span className="pointer-events-none absolute inset-x-0 bottom-3 text-sm text-white drop-shadow">{busy ? "Found it. Opening…" : "Camera on: point at the QR label or the serial barcode"}</span>}
          </div>
          {!fromUrl && (
            <Button
              variant="secondary"
              onClick={() => {
                setError(null);
                setCamera("starting");
                setAttempt((n) => n + 1);
              }}
            >
              Restart camera
            </Button>
          )}
        </Card>
        <Card>
          <div className="mb-2 text-xs text-muted">Camera not working? Type the code or the serial instead.</div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void lookUp(typed);
            }}
          >
            <Field label="QR code or serial number">{(id) => <Input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="e.g. BMERC-7K3QX9MD or HB19J0000123" autoCapitalize="characters" />}</Field>
            <Button type="submit" variant="secondary" className="w-full" busy={busy}>
              Look up
            </Button>
          </form>
          <p className="mt-4 text-[13px] text-muted">
            No label yet? <Link className="font-semibold text-info" href="/devices">Search by serial number</Link>
          </p>
        </Card>
      </div>
    </>
  );
}
