"use client";

import QRCode from "qrcode";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { money, type BillingInvoice } from "@/lib/billing";
import type { CryptoWallet } from "@/lib/types";
import { Alert, Button, Card, Field, Input } from "@/components/ui";

/** Largest file the API takes (4 MB). Photos are shrunk before sending, so this mostly limits PDFs. */
const MAX_BYTES = 4 * 1024 * 1024;

/** Phone photos are several MB: redraw them at most 1600 px wide as JPEG, which keeps a slip readable at a few hundred kB. */
async function shrinkImage(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.size < 600 * 1024) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), "image/jpeg", 0.85));
}

async function toBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function WalletQr({ address }: { address: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(address, { margin: 1, width: 160 }).then((u) => live && setSrc(u)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [address]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={`QR code of ${address}`} width={120} height={120} className="rounded-lg bg-white" /> : <div className="h-[120px] w-[120px]" />;
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="secondary"
      className="h-9"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        });
      }}
    >
      {done ? "Copied" : "Copy address"}
    </Button>
  );
}

/** The plan's US dollar price, paid as the same number of USDT. */
export const usdtAmount = (cents: number) => (cents / 100).toFixed(2);

/**
 * Pay with USDT by hand (owner's decision 2026-12-02): send the invoice's US dollar total as the same number of USDT
 * to BMERC's wallet on the network shown, then upload a screenshot. BMERC checks it and confirms; the plan starts then.
 */
export function CryptoPay({ i, wallet, onDone }: { i: BillingInvoice; wallet: CryptoWallet; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const amount = usdtAmount(i.totalCents);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const txid = String(new FormData(e.currentTarget).get("txid") ?? "").trim();
    setError(null);
    setFields({});
    if (!file) return setFields({ file: "Upload a screenshot of the transfer from your wallet or exchange" });
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) && file.type !== "application/pdf") return setFields({ file: "Upload a picture (JPG, PNG, WebP) or a PDF" });
    setBusy(true);
    try {
      const blob = await shrinkImage(file);
      if (blob.size > MAX_BYTES) {
        setBusy(false);
        return setFields({ file: "The file is too large. Use a picture or a PDF under 4 MB" });
      }
      const name = blob === file ? file.name : file.name.replace(/\.[^.]+$/, "") + ".jpg";
      await api(`/billing/invoices/${i.id}/crypto-slip`, { method: "POST", body: { walletId: wallet.id, txid: txid || undefined, fileName: name, data: await toBase64(blob) } });
      onDone();
    } catch (err) {
      const byField = err instanceof ApiError ? err.fieldErrors() : {};
      setFields(byField);
      setError(Object.keys(byField).length ? null : errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card className="mt-4 max-w-[720px]">
      <b className="text-base">Pay with USDT</b>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>
          Send <b className="text-ink">{amount} USDT</b> (the invoice total of {money(i.totalCents, i.currency)}) to the address below.
        </li>
        <li>
          Send on <b className="text-ink">{wallet.network}</b> only. USDT sent on another network is lost.
        </li>
        <li>Upload a screenshot of the transfer. BMERC checks it and starts your plan.</li>
      </ol>
      <form onSubmit={submit} noValidate className="mt-4">
        {error && <Alert>{error}</Alert>}
        <div className="mb-4 flex flex-wrap items-start gap-4 rounded-lg bg-[#f5f8ff] p-4">
          <WalletQr address={wallet.address} />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-muted">Amount</div>
            <div className="font-semibold text-navy">{amount} USDT</div>
            <div className="mt-2 text-xs font-medium text-muted">Network</div>
            <div className="font-semibold text-navy">{wallet.network}</div>
            <div className="mt-2 text-xs font-medium text-muted">Wallet address</div>
            <div className="break-all font-mono text-sm text-ink">{wallet.address}</div>
            {wallet.note && <div className="mt-2 whitespace-pre-line text-[13px] font-semibold text-warn">{wallet.note}</div>}
            <div className="mt-3">
              <CopyButton text={wallet.address} />
            </div>
          </div>
        </div>
        <Field label="Screenshot of the transfer" error={fields.file ?? fields.data ?? fields.fileName ?? fields.walletId}>
          {(id) => (
            // Our own button and file name: the browser's file picker shows its text in the computer's language (e.g. Thai).
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor={id} className="inline-flex h-10 cursor-pointer items-center rounded-lg bg-field px-4 text-sm font-semibold text-navy hover:bg-[#e3e9fb] focus-within:ring-2 focus-within:ring-info/40">
                Choose file
                <input id={id} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="sr-only" />
              </label>
              <span className="min-w-0 break-all text-sm text-muted">{file ? file.name : "No file chosen (JPG, PNG, WebP or PDF)"}</span>
            </div>
          )}
        </Field>
        <Field label="Transaction ID (optional)" error={fields.txid} hint="The transaction hash from your wallet or exchange. It helps BMERC find your payment faster">
          {(id) => <Input id={id} name="txid" autoComplete="off" placeholder="e.g. 3f5a…c91e" />}
        </Field>
        <Button type="submit" busy={busy} className="w-full">
          Send screenshot for checking
        </Button>
      </form>
    </Card>
  );
}
