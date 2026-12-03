"use client";

import { USDT_NETWORKS } from "@bmerc/shared";
import { useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/format";
import { Alert, Button, Card, ErrorState, Field, Input, Loading, PageHeader, Select, Table, Textarea } from "@/components/ui";
import { Icon, type IconName } from "@/components/icons";
import { OwnerOnly } from "../owner-only";

// Payments → payment channels (owner's request 2026-12-04, modelled on the TAAS "Payment Channels" page): every way
// companies can pay a plan invoice. Several USDT wallets and bank accounts can be kept; one of each kind is on at a
// time and that is the one companies see at checkout. Card (Stripe) is set up with keys on the server, so it is
// shown here but not edited.

type Kind = "usdt" | "wire";
interface Wallet {
  id: string;
  network: string;
  address: string;
  note: string | null;
  isActive: boolean;
  createdAt: string;
}
interface Bank {
  id: string;
  accountName: string;
  bankName: string;
  accountNumber: string;
  swift: string;
  bankAddress: string | null;
  note: string | null;
  isActive: boolean;
  createdAt: string;
}
interface Channels {
  card: { on: boolean; mode: "live" | "test" | null; webhook: boolean };
  wallets: Wallet[];
  banks: Bank[];
}
type Editing = { kind: Kind; row: Wallet | Bank | null } | null;

const TYPE: Record<"card" | Kind, { label: string; icon: IconName; chip: string; iconBox: string }> = {
  card: { label: "Stripe (Card)", icon: "dollar", chip: "bg-[#ede9fe] text-[#5b21b6]", iconBox: "bg-[#ede9fe] text-[#5b21b6]" },
  usdt: { label: "USDT (Crypto)", icon: "lock", chip: "bg-[#fef3c7] text-warn", iconBox: "bg-[#fef3c7] text-warn" },
  wire: { label: "International wire", icon: "globe", chip: "bg-[#e0e7ff] text-[#3730a3]", iconBox: "bg-[#e0e7ff] text-[#3730a3]" },
};

export function PaymentChannelsPage() {
  return (
    <OwnerOnly>
      <ChannelsView />
    </OwnerOnly>
  );
}

function ChannelsView() {
  const ch = useApi<Channels>("/platform/payment-channels");
  const [editing, setEditing] = useState<Editing>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (ch.error) return <ErrorState error={ch.error} onRetry={ch.reload} />;
  if (!ch.data) return <Loading />;
  const d = ch.data;
  const total = d.wallets.length + d.banks.length + 1;
  const on = d.wallets.filter((w) => w.isActive).length + d.banks.filter((b) => b.isActive).length + (d.card.on ? 1 : 0);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      ch.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  const toggle = (kind: Kind, id: string, active: boolean) => run(id, () => api(`/platform/payment-channels/${kind}/${id}/active`, { method: "POST", body: { active } }));
  const remove = (kind: Kind, id: string, name: string) =>
    window.confirm(`Delete ${name}? This cannot be undone.`) && run(id, () => api(`/platform/payment-channels/${kind}/${id}`, { method: "DELETE" }));

  type Row = { key: string; kind: "card" | Kind; name: string; details: ReactNode; created: string | null; active: boolean; row?: Wallet | Bank };
  const rows: Row[] = [
    {
      key: "card",
      kind: "card",
      name: "Stripe",
      details: d.card.on ? (
        <>
          {d.card.mode === "live" ? "Live payments" : "Test mode (no real money)"} · {d.card.webhook ? "confirms itself" : <span className="text-danger">webhook not set</span>}
        </>
      ) : (
        "Not set up. Card keys are added on the server (Railway)"
      ),
      created: null,
      active: d.card.on,
    },
    ...d.wallets.map((w): Row => ({
      key: w.id,
      kind: "usdt",
      name: `USDT · ${w.network}`,
      details: <span className="font-mono">{w.address.length > 26 ? `${w.address.slice(0, 14)}…${w.address.slice(-8)}` : w.address}</span>,
      created: w.createdAt,
      active: w.isActive,
      row: w,
    })),
    ...d.banks.map((b): Row => ({
      key: b.id,
      kind: "wire",
      name: b.accountName,
      details: (
        <>
          <span className="font-mono">{b.accountNumber}</span> · {b.bankName} ({b.swift})
        </>
      ),
      created: b.createdAt,
      active: b.isActive,
      row: b,
    })),
  ];

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle="Ways companies pay for their plan. Keep several wallets and bank accounts; one of each kind is on at checkout"
        actions={
          !editing && (
            <Button icon="plus" onClick={() => setEditing({ kind: "usdt", row: null })}>
              Add channel
            </Button>
          )
        }
      />
      <div className="mb-4 grid gap-4 md:grid-cols-3">
        <Summary icon="building" box={TYPE.wire.iconBox} badge="Manual" badgeClass="bg-[#e0f2fe] text-info" value={d.banks.length} label="Bank transfer accounts" />
        <Summary icon="lock" box={TYPE.usdt.iconBox} badge="Crypto" badgeClass="bg-[#fef3c7] text-warn" value={d.wallets.length} label="USDT wallets" />
        <Summary
          icon="globe"
          box="bg-[#d1fae5] text-success"
          badge={total - on ? `${total - on} off` : "All on"}
          badgeClass={total - on ? "bg-[#fef3c7] text-warn" : "bg-[#d1fae5] text-success"}
          value={
            <>
              {on}
              <span className="text-xl text-muted">/{total}</span>
            </>
          }
          label="Channels on"
        />
      </div>

      {editing && (
        <ChannelForm
          key={editing.row ? editing.row.id : `new-${editing.kind}`}
          editing={editing}
          onKind={(kind) => setEditing({ kind, row: null })}
          onClose={() => setEditing(null)}
          onSaved={() => (setEditing(null), ch.reload())}
        />
      )}
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}

      <div className="mb-3 flex items-center justify-between">
        <b className="flex items-center gap-2 text-base">
          <Icon name="list" size={18} className="text-info" /> Configured channels
        </b>
        <span className="rounded-md bg-field px-2 py-1 text-xs text-muted">{total} channels</span>
      </div>
      <Table
        variant="table"
        rows={rows}
        rowKey={(r) => r.key}
        columns={[
          {
            header: "Channel",
            className: "min-w-[200px]",
            cell: (r) => (
              <span className={`flex items-center gap-3 ${r.active ? "" : "opacity-60"}`}>
                <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-lg ${TYPE[r.kind].iconBox}`}>
                  <Icon name={TYPE[r.kind].icon} size={18} />
                </span>
                <b className="text-ink">{r.name}</b>
              </span>
            ),
          },
          { header: "Type", cell: (r) => <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${TYPE[r.kind].chip}`}>{TYPE[r.kind].label}</span> },
          { header: "Details", className: "max-w-[320px] text-sm text-muted", cell: (r) => r.details },
          { header: "Created", className: "whitespace-nowrap text-sm text-muted", cell: (r) => (r.created ? fmtDate(r.created) : "—") },
          {
            header: "Status",
            cell: (r) =>
              r.kind === "card" ? (
                <Switch on={r.active} disabled title="Card payments are turned on with the Stripe keys on the server" />
              ) : (
                <Switch on={r.active} busy={busy === r.key} title={r.active ? "On: companies see it at checkout" : "Off"} onClick={() => toggle(r.kind as Kind, r.key, !r.active)} />
              ),
          },
          {
            header: "Actions",
            className: "text-right",
            cell: (r) =>
              r.kind === "card" ? (
                <span className="text-xs text-muted">On the server</span>
              ) : (
                <span className="flex justify-end gap-1">
                  <IconButton icon="pencil" label={`Edit ${r.name}`} onClick={() => setEditing({ kind: r.kind as Kind, row: r.row! })} />
                  <IconButton
                    icon="trash"
                    label={r.active ? "Switch it off before deleting" : `Delete ${r.name}`}
                    disabled={r.active || busy === r.key}
                    onClick={() => remove(r.kind as Kind, r.key, r.name)}
                  />
                </span>
              ),
          },
        ]}
      />
      <p className="mt-3 text-xs text-muted">Turning a wallet or account on switches off the other one of the same kind. Slips already sent keep the details they were paid to.</p>
    </>
  );
}

function Summary({ icon, box, badge, badgeClass, value, label }: { icon: IconName; box: string; badge: string; badgeClass: string; value: ReactNode; label: string }) {
  return (
    <Card>
      <div className="flex items-start justify-between">
        <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${box}`}>
          <Icon name={icon} size={20} />
        </span>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badgeClass}`}>{badge}</span>
      </div>
      <div className="mt-4 text-[32px] font-bold leading-none text-navy">{value}</div>
      <div className="mt-1.5 text-sm text-muted">{label}</div>
    </Card>
  );
}

function Switch({ on, busy, disabled, title, onClick }: { on: boolean; busy?: boolean; disabled?: boolean; title: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={title}
      title={title}
      disabled={disabled || busy}
      onClick={onClick}
      className={`relative h-6 w-11 flex-none rounded-full outline-none transition-colors disabled:cursor-not-allowed ${on ? "bg-success" : "bg-[#c4c9d4]"} ${busy ? "opacity-60" : ""}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

function IconButton({ icon, label, disabled, onClick }: { icon: IconName; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="rounded-lg p-2 text-muted outline-none hover:bg-field hover:text-navy disabled:cursor-not-allowed disabled:opacity-40">
      <Icon name={icon} size={17} />
    </button>
  );
}

/** Add a channel (choose USDT or wire transfer) or edit one. */
function ChannelForm({ editing, onKind, onClose, onSaved }: { editing: NonNullable<Editing>; onKind: (k: Kind) => void; onClose: () => void; onSaved: () => void }) {
  const { kind, row } = editing;
  const w = kind === "usdt" ? (row as Wallet | null) : null;
  const b = kind === "wire" ? (row as Bank | null) : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? "").trim();
    const body =
      kind === "usdt"
        ? { network: get("network"), address: get("address"), note: get("note") || null }
        : { accountName: get("accountName"), bankName: get("bankName"), accountNumber: get("accountNumber"), swift: get("swift"), bankAddress: get("bankAddress") || null, note: get("note") || null };
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await api(row ? `/platform/payment-channels/${kind}/${row.id}` : `/platform/payment-channels/${kind}`, { method: row ? "PATCH" : "POST", body });
      onSaved();
    } catch (err) {
      const byField = err instanceof ApiError ? err.fieldErrors() : {};
      setFields(byField);
      setError(Object.keys(byField).length ? null : errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card className="mb-4 max-w-[760px] border-2 border-info/40">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-base">{row ? `Edit ${kind === "usdt" ? "USDT wallet" : "bank account"}` : "Add a payment channel"}</b>
        {!row && (
          <div role="radiogroup" aria-label="Channel type" className="flex rounded-lg bg-field p-1">
            {(["usdt", "wire"] as Kind[]).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => onKind(k)}
                className={`flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-semibold outline-none ${kind === k ? "bg-primary text-white" : "text-navy hover:bg-soft"}`}
              >
                <Icon name={TYPE[k].icon} size={15} />
                {k === "usdt" ? "USDT wallet" : "Bank account (wire)"}
              </button>
            ))}
          </div>
        )}
      </div>
      <form onSubmit={submit} noValidate className="mt-4">
        {error && <Alert>{error}</Alert>}
        {kind === "usdt" ? (
          <>
            <Field label="Network" error={fields.network} hint="Companies must send on this network. Check it matches your wallet">
              {(id) => (
                <Select id={id} name="network" defaultValue={w?.network ?? ""}>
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
              {(id) => <Input id={id} name="address" defaultValue={w?.address ?? ""} autoComplete="off" spellCheck={false} className="font-mono" placeholder="Paste the address from your wallet" />}
            </Field>
            <Field label="Instructions for companies (optional)" error={fields.note}>
              {(id) => <Textarea id={id} name="note" defaultValue={w?.note ?? ""} placeholder="e.g. Send only USDT. Other coins are lost." />}
            </Field>
          </>
        ) : (
          <>
            <div className="grid gap-x-4 sm:grid-cols-2">
              <Field label="Account name" error={fields.accountName}>
                {(id) => <Input id={id} name="accountName" defaultValue={b?.accountName ?? "Hidden Mines Co., Ltd."} />}
              </Field>
              <Field label="Bank name" error={fields.bankName}>
                {(id) => <Input id={id} name="bankName" defaultValue={b?.bankName ?? ""} placeholder="e.g. Kasikornbank" />}
              </Field>
            </div>
            <div className="grid gap-x-4 sm:grid-cols-[1fr_200px]">
              <Field label="Account number or IBAN" error={fields.accountNumber}>
                {(id) => <Input id={id} name="accountNumber" defaultValue={b?.accountNumber ?? ""} autoComplete="off" spellCheck={false} className="font-mono" />}
              </Field>
              <Field label="SWIFT / BIC" error={fields.swift}>
                {(id) => <Input id={id} name="swift" defaultValue={b?.swift ?? ""} autoComplete="off" spellCheck={false} className="font-mono uppercase" placeholder="e.g. KASITHBK" />}
              </Field>
            </div>
            <Field label="Bank address (optional)" error={fields.bankAddress}>
              {(id) => <Input id={id} name="bankAddress" defaultValue={b?.bankAddress ?? ""} placeholder="Branch and city, as your bank gives it for international transfers" />}
            </Field>
            <Field label="Instructions for companies (optional)" error={fields.note}>
              {(id) => <Textarea id={id} name="note" defaultValue={b?.note ?? "The sender pays all transfer fees, so we receive the full amount."} />}
            </Field>
          </>
        )}
        <p className="mb-4 text-[13px] text-muted">{row ? "Check the details twice." : "A new channel is switched on at once, and the other one of the same kind goes off."}</p>
        <div className="flex gap-2.5">
          <Button type="submit" busy={busy}>
            {row ? "Save" : "Add channel"}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
