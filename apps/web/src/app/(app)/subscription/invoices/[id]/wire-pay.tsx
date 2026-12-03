"use client";

import { useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { money, type BillingInvoice } from "@/lib/billing";
import { shrinkImage, toBase64 } from "@/lib/image";
import type { BankAccount } from "@/lib/types";
import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { Icon } from "@/components/icons";

const MAX_BYTES = 4 * 1024 * 1024;

function CopyLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line py-2.5 last:border-0">
      <div className="min-w-0">
        <div className="text-xs font-medium text-muted">{label}</div>
        <div className={`whitespace-pre-line break-all text-sm ${strong ? "font-bold text-navy" : "font-semibold text-ink"}`}>{value}</div>
      </div>
      <button
        type="button"
        className="flex h-8 flex-none items-center gap-1.5 rounded-lg bg-field px-2.5 text-xs font-semibold text-navy outline-none hover:bg-soft"
        onClick={() =>
          void navigator.clipboard?.writeText(value).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          })
        }
      >
        <Icon name={done ? "check" : "clipboard"} size={14} />
        {done ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/**
 * Pay by wire transfer (owner's decision 2026-12-04): wire the invoice total in US dollars to BMERC's bank with the
 * invoice number as the reference, then upload the bank's transfer slip. The sender pays all transfer fees.
 * BMERC checks the bank and confirms; the plan starts then.
 */
export function WirePay({ i, bank, onDone }: { i: BillingInvoice; bank: BankAccount; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const amount = money(i.totalCents, i.currency);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reference = String(new FormData(e.currentTarget).get("reference") ?? "").trim();
    setError(null);
    setFields({});
    if (!file) return setFields({ file: "Upload the transfer slip from your bank" });
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) && file.type !== "application/pdf") return setFields({ file: "Upload a picture (JPG, PNG, WebP) or a PDF" });
    setBusy(true);
    try {
      const blob = await shrinkImage(file);
      if (blob.size > MAX_BYTES) {
        setBusy(false);
        return setFields({ file: "The file is too large. Use a picture or a PDF under 4 MB" });
      }
      const name = blob === file ? file.name : file.name.replace(/\.[^.]+$/, "") + ".jpg";
      await api(`/billing/invoices/${i.id}/wire-slip`, { method: "POST", body: { bankAccountId: bank.id, reference: reference || undefined, fileName: name, data: await toBase64(blob) } });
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
      <b className="text-base">Pay by wire transfer</b>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>
          Wire <b className="text-ink">{amount}</b> in US dollars to the account below.
        </li>
        <li>
          Put <b className="text-ink">{i.number}</b> in the payment reference, so BMERC knows the money is from you.
        </li>
        <li>
          <b className="text-ink">You pay all transfer fees</b> (your bank&apos;s and any intermediary bank&apos;s), so BMERC receives the full {amount}.
        </li>
        <li>Upload the transfer slip from your bank. BMERC checks the account and starts your plan. A wire can take 1–5 working days.</li>
      </ol>
      <form onSubmit={submit} noValidate className="mt-4">
        {error && <Alert>{error}</Alert>}
        <div className="mb-4 rounded-lg bg-[#f5f8ff] px-4 py-1.5">
          <CopyLine label="Amount (USD)" value={(i.totalCents / 100).toFixed(2)} strong />
          <CopyLine label="Payment reference" value={i.number} strong />
          <CopyLine label="Account name" value={bank.accountName} />
          <CopyLine label="Account number / IBAN" value={bank.accountNumber} />
          <CopyLine label="Bank" value={bank.bankName} />
          <CopyLine label="SWIFT / BIC" value={bank.swift} />
          {bank.bankAddress && <CopyLine label="Bank address" value={bank.bankAddress} />}
          {bank.note && <div className="whitespace-pre-line py-2.5 text-[13px] font-semibold text-warn">{bank.note}</div>}
        </div>
        <Field label="Transfer slip" error={fields.file ?? fields.data ?? fields.fileName ?? fields.bankAccountId}>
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
        <Field label="Bank reference (optional)" error={fields.reference} hint="The transfer number on your bank slip. It helps BMERC find your payment faster">
          {(id) => <Input id={id} name="reference" autoComplete="off" maxLength={100} placeholder="e.g. FT26338XYZ12" />}
        </Field>
        <Button type="submit" busy={busy} className="w-full">
          Send slip for checking
        </Button>
      </form>
    </Card>
  );
}
