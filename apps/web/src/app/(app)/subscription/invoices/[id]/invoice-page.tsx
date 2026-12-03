"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useSession } from "@/lib/session";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { money, vatText, type BillingInvoice } from "@/lib/billing";
import { NoAccess } from "@/components/app-shell";
import { Alert, Button, ButtonLink, Card, ErrorState, Facts, Loading, PageHeader, Table } from "@/components/ui";
import { InvoiceStatus } from "../../invoice-status";
import type { BankAccount, CryptoWallet } from "@/lib/types";
import { CryptoPay, usdtAmount } from "./crypto-pay";
import { WirePay } from "./wire-pay";

/**
 * One plan invoice. Open: prototype "Choose a payment method". Paid: prototype "Receipt".
 * Card: Stripe Checkout (Stripe's own page), confirmed by Stripe's webhook. No PayPal (dropped by the owner 2026-12-02).
 * Wire transfer (added 2026-12-04) and crypto: by hand, the company wires money or sends coins
 * to a wallet the platform owner set and attaches the slip; the owner confirms it in Pending payments.
 */
export function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const allowed = can("company_admin");
  const inv = useApi<BillingInvoice>(allowed ? `/billing/invoices/${id}` : null);
  if (!allowed) return <NoAccess />;
  if (inv.error) return <ErrorState error={inv.error} onRetry={inv.reload} />;
  if (!inv.data) return <Loading />;
  return inv.data.status === "paid" ? <Receipt i={inv.data} /> : <Pay i={inv.data} reload={inv.reload} />;
}

/** Back from Stripe: the webhook usually lands within seconds, so check again for up to a minute. */
function useConfirmingCard(open: boolean, reload: () => void) {
  const returned = useSearchParams().get("card") === "done";
  const [tries, setTries] = useState(0);
  const waiting = returned && open && tries < 20;
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => {
      setTries((n) => n + 1);
      reload();
    }, 3000);
    return () => clearTimeout(t);
  }, [waiting, tries, reload]);
  return { returned, waiting };
}

function Pay({ i, reload }: { i: BillingInvoice; reload: () => void }) {
  const [cardBusy, setCardBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const card = useConfirmingCard(i.status === "open", reload);
  const replaced = useSearchParams().get("replaced");
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const stale = !!i.priceChanged;
  const usdt = useApi<{ wallet: CryptoWallet | null }>(i.status === "open" && !i.reported ? "/billing/usdt-wallet" : null);
  const wallet = usdt.data?.wallet ?? null;
  const cryptoOn = !!wallet;
  const wire = useApi<{ bank: BankAccount | null }>(i.status === "open" && !i.reported ? "/billing/bank-account" : null);
  const bank = wire.data?.bank ?? null;
  const [show, setShow] = useState<"usdt" | "wire" | null>(null);
  const showCrypto = show === "usdt";

  /** The plan price changed since this invoice was issued: checkout again for an invoice at today's price. */
  async function getUpdatedInvoice() {
    if (!i.plan) return;
    setRefreshing(true);
    setError(null);
    try {
      const r = await api<{ id: string }>("/billing/checkout", { method: "POST", body: { planId: i.plan.id } });
      router.replace(`/subscription/invoices/${r.id}?${new URLSearchParams({ replaced: i.number })}`);
    } catch (e) {
      setError(errorMessage(e));
      setRefreshing(false);
    }
  }

  async function payByCard() {
    setCardBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>(`/billing/invoices/${i.id}/pay-card`, { method: "POST" });
      window.location.href = url; // Stripe's payment page; it sends the person back here afterwards
    } catch (e) {
      setError(errorMessage(e));
      setCardBusy(false);
    }
  }
  const back = (
    <ButtonLink href="/subscription" variant="secondary">
      Back to subscription
    </ButtonLink>
  );

  return (
    <>
      <PageHeader title="Choose a payment method" subtitle={`Invoice ${i.number} · ${i.plan?.name ?? ""} plan · ${money(i.totalCents, i.currency)}`} actions={back} />
      {replaced && i.status === "open" && (
        <div className="mb-4 max-w-[720px]">
          <Alert tone="neutral">Your earlier unpaid plan invoice ({replaced}) was cancelled, so you only pay this one.</Alert>
        </div>
      )}
      {card.returned && i.status === "open" && (
        <div className="mb-4 max-w-[720px]">
          <Alert tone="neutral">
            {card.waiting
              ? "Thank you. Stripe is confirming your card payment; this page updates by itself in a few seconds."
              : "We have not received Stripe's confirmation yet. If your card was charged, the invoice updates shortly; you can also contact BMERC."}
          </Alert>
        </div>
      )}
      {i.status === "void" ? (
        <Alert tone="neutral">This invoice was cancelled. Choose a plan again on the subscription page.</Alert>
      ) : i.reported ? (
        <Card className="max-w-[720px]">
          <b className="text-base">Payment reported</b>
          <p className="mt-2 leading-relaxed text-muted">
            You reported this payment ({i.paymentRef}). BMERC checks it and confirms; the plan starts then. You do not need to do anything else.
          </p>
          <a href={`/api/v1/billing/invoices/${i.id}/slip`} target="_blank" rel="noopener" className="mt-2 inline-block text-sm font-semibold text-info hover:underline">
            View the slip you sent
          </a>
          <div className="mt-3">
            <InvoiceStatus invoice={i} />
          </div>
        </Card>
      ) : (
        <>
          {error && (
            <div className="mb-4 max-w-[720px]">
              <Alert>{error}</Alert>
            </div>
          )}
          {stale && (
            <div className="mb-4 flex max-w-[720px] flex-wrap items-center justify-between gap-3 rounded-lg bg-[#fff5e0] px-4 py-3 text-sm">
              <span className="font-medium text-warn">The {i.plan?.name ?? ""} plan price has changed since this invoice was issued. Get an updated invoice to pay today&apos;s price.</span>
              <Button busy={refreshing} onClick={getUpdatedInvoice}>
                Get updated invoice
              </Button>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-3">
            <Card className={i.cardPayments ? "" : "opacity-70"}>
              <b className="text-base">Credit or debit card</b>
              <p className="mb-4 mt-2 leading-relaxed text-muted">Pay {money(i.totalCents, i.currency)} on Stripe&apos;s secure page. Your plan starts as soon as the payment goes through.</p>
              <Button className="w-full" icon="lock" busy={cardBusy} disabled={!i.cardPayments || stale} onClick={payByCard}>
                {i.cardPayments ? "Pay by card" : "Available soon"}
              </Button>
            </Card>
            <Card className={cryptoOn ? "" : "opacity-70"}>
              <b className="text-base">USDT (crypto)</b>
              <p className="mb-4 mt-2 leading-relaxed text-muted">Send {usdtAmount(i.totalCents)} USDT{wallet ? ` on ${wallet.network}` : ""}, then upload a screenshot. BMERC checks it and starts your plan.</p>
              <Button className="w-full" variant={showCrypto ? "secondary" : "primary"} disabled={!cryptoOn || stale} onClick={() => setShow((v) => (v === "usdt" ? null : "usdt"))}>
                {cryptoOn ? (showCrypto ? "Hide USDT details" : "Pay with USDT") : "Available soon"}
              </Button>
            </Card>
            <Card className={bank ? "" : "opacity-70"}>
              <b className="text-base">Wire transfer</b>
              <p className="mb-4 mt-2 leading-relaxed text-muted">Wire {money(i.totalCents, i.currency)} from your bank, then upload the slip. You pay the transfer fees. BMERC checks it and starts your plan.</p>
              <Button className="w-full" variant={show === "wire" ? "secondary" : "primary"} disabled={!bank || stale} onClick={() => setShow((v) => (v === "wire" ? null : "wire"))}>
                {bank ? (show === "wire" ? "Hide bank details" : "Pay by wire transfer") : "Available soon"}
              </Button>
            </Card>
          </div>
          {showCrypto && wallet && !stale && <CryptoPay i={i} wallet={wallet} onDone={reload} />}
          {show === "wire" && bank && !stale && <WirePay i={i} bank={bank} onDone={reload} />}
        </>
      )}
      <Card className="mt-4 max-w-[720px]">
        <Facts
          items={[
            ["Invoice", i.number],
            ["Due", fmtDate(i.dueAt)],
            ["Plan", i.plan?.name ?? "—"],
            ["Amount", `${money(i.amountCents, i.currency)} + VAT ${vatText(i.taxRateBps)} = ${money(i.totalCents, i.currency)}`],
          ]}
        />
      </Card>
    </>
  );
}

function Receipt({ i }: { i: BillingInvoice }) {
  const c = i.company!;
  return (
    <>
      <style>{`@media print { aside, header, .no-print { display: none !important; } main { margin: 0 !important; padding: 0 !important; } }`}</style>
      <PageHeader
        title={`Receipt ${i.number}`}
        subtitle={`${c.name} · Paid`}
        actions={
          <span className="no-print flex gap-2.5">
            <ButtonLink href="/subscription" variant="secondary">
              Back
            </ButtonLink>
            <Button onClick={() => window.print()}>Print</Button>
          </span>
        }
      />
      <Card className="mb-4">
        <Facts
          items={[
            ["Bill to", c.legalName ?? c.name],
            ["Tax ID", c.taxId ?? "—"],
            ["Billing email", c.billingEmail ?? "—"],
            ["Payment method", i.paymentRef ?? "—"],
            ["Paid on", fmtDateTime(i.paidAt)],
            ["Billing address", c.billingAddress ?? "—"],
          ]}
        />
      </Card>
      <Table
        variant="table"
        rows={[i]}
        rowKey={(x) => x.id}
        columns={[
          { header: "Item", cell: (x) => `BMERC ${x.plan?.name ?? ""} plan` },
          { header: "Period", cell: (x) => `${fmtDate(x.periodStart)} – ${fmtDate(x.periodEnd)}` },
          { header: "Amount", cell: (x) => money(x.amountCents, x.currency) },
          { header: "Status", cell: (x) => <InvoiceStatus invoice={x} /> },
        ]}
      />
      <Card className="ml-auto mt-4 max-w-[360px] text-sm">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{money(i.amountCents, i.currency)}</span>
        </div>
        <div className="mt-1 flex justify-between text-muted">
          <span>VAT {vatText(i.taxRateBps)}</span>
          <span>{money(i.taxCents, i.currency)}</span>
        </div>
        <div className="mt-2 flex justify-between border-t border-soft pt-2 font-bold">
          <span>Total paid</span>
          <span>{money(i.totalCents, i.currency)}</span>
        </div>
      </Card>
      <p className="mt-4 text-xs text-muted">This is a receipt, not a tax invoice.</p>
    </>
  );
}
