"use client";

import { USDT_NETWORKS } from "@bmerc/shared";
import { useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import type { CryptoWallet } from "@/lib/types";
import { Alert, Button, Card, ErrorState, Field, Input, Loading, PageHeader, Select, Textarea } from "@/components/ui";
import { OwnerOnly } from "../owner-only";

/**
 * The one USDT wallet companies pay plan invoices into, by hand. A company sees it on the invoice, sends the plan's
 * US dollar price as the same number of USDT and uploads a screenshot; you check it on Pending payments.
 */
export function CryptoWalletsPage() {
  return (
    <OwnerOnly>
      <UsdtWallet />
    </OwnerOnly>
  );
}

function UsdtWallet() {
  const current = useApi<{ wallet: CryptoWallet | null }>("/platform/usdt-wallet");
  if (current.error) return <ErrorState error={current.error} onRetry={current.reload} />;
  if (!current.data) return <Loading />;
  const w = current.data.wallet;
  return (
    <>
      <PageHeader title="USDT wallet" subtitle="Where companies pay for their plan in USDT" />
      {/* Keyed on the saved wallet, so the form shows what is stored after each save. */}
      <WalletForm key={w ? `${w.id}:${w.note ?? ""}` : "none"} wallet={w} onSaved={current.reload} />
    </>
  );
}

function WalletForm({ wallet, onSaved }: { wallet: CryptoWallet | null; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? "").trim();
    const body = { network: get("network"), address: get("address"), note: get("note") || null };
    if (body.address && !body.network) return setFields({ network: "Choose the network" });
    setBusy(true);
    setError(null);
    setFields({});
    setSaved(false);
    try {
      await api("/platform/usdt-wallet", { method: "PUT", body: { ...body, network: body.network || USDT_NETWORKS[0] } });
      setSaved(true);
      onSaved();
    } catch (err) {
      const byField = err instanceof ApiError ? err.fieldErrors() : {};
      setFields(byField);
      setError(Object.keys(byField).length ? null : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-[720px]">
      <b className="text-base">USDT wallet</b>
      <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
        Companies who choose USDT send the plan&apos;s US dollar price as the same number of USDT to this address, then upload a screenshot. You check it on{" "}
        <b className="text-ink">Pending payments</b>. Leave it empty to not offer USDT.
      </p>
      <div className="mt-4">
        <Alert tone={wallet ? "success" : "info"}>
          {wallet ? `Set. Companies see USDT at checkout (${wallet.network}).` : "Not set. Companies do not see USDT at checkout."}
        </Alert>
      </div>
      <form onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        {saved && <Alert tone="success">Saved.</Alert>}
        <Field label="Network" error={fields.network} hint="Companies must send on this network. Check it matches your wallet">
          {(id) => (
            <Select id={id} name="network" defaultValue={wallet?.network ?? ""}>
              <option value="">Choose the network</option>
              {USDT_NETWORKS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Wallet address" error={fields.address}>
          {(id) => <Input id={id} name="address" defaultValue={wallet?.address ?? ""} autoComplete="off" spellCheck={false} className="font-mono" placeholder="Paste the address from your wallet" />}
        </Field>
        <Field label="Instructions for companies (optional)" error={fields.note}>
          {(id) => <Textarea id={id} name="note" defaultValue={wallet?.note ?? ""} placeholder="e.g. Send only USDT. Other coins are lost." />}
        </Field>
        <p className="mb-4 text-[13px] text-muted">Check the address twice. Money sent to a wrong address cannot be recovered. Invoices keep the address they were shown.</p>
        <Button type="submit" busy={busy}>
          Save
        </Button>
      </form>
    </Card>
  );
}
