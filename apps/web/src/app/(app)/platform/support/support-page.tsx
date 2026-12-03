"use client";

import { ROLE_LABEL, type Role } from "@bmerc/shared";
import Link from "next/link";
import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { fmtDateTime } from "@/lib/format";
import { Composer, MessageList, type SupportMessage } from "@/components/support-chat";
import { Button, Card, Chip, ErrorState, Loading, PageHeader, Pills } from "@/components/ui";
import { OwnerOnly } from "../owner-only";

type Status = "open" | "solved" | "all";
interface Person {
  id: string;
  fullName: string;
  email: string;
  role: Role | null;
}
interface ThreadRow {
  id: string;
  status: "open" | "solved";
  lastMessageAt: string;
  last: { body: string; fromSupport: boolean } | null;
  unread: number;
  user: Person | null;
  company: { id: string; name: string };
}
interface ThreadDetail {
  id: string;
  status: "open" | "solved";
  user: (Person & { isActive: boolean }) | null;
  company: { id: string; name: string } | null;
  messages: SupportMessage[];
}

/** Messages from company staff to the BMERC team (the Support button in the app), and the answers. */
export function SupportInboxPage() {
  return (
    <OwnerOnly>
      <Inbox />
    </OwnerOnly>
  );
}

function Inbox() {
  const [status, setStatus] = useState<Status>("open");
  const [selected, setSelected] = useState<string | null>(null);
  const list = useApi<ThreadRow[]>(`/platform/support/threads?status=${status}`);
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  const rows = list.data;
  const current = selected ?? rows?.[0]?.id ?? null;

  return (
    <>
      <PageHeader title="Support inbox" subtitle="Messages from company staff. Only the person who wrote sees your answer" />
      <Pills
        label="Show"
        value={status}
        onChange={(s) => (setStatus(s), setSelected(null))}
        options={[
          { value: "open", label: "Open" },
          { value: "solved", label: "Solved" },
          { value: "all", label: "All" },
        ]}
      />
      {!rows ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Card className="text-sm text-muted">{status === "open" ? "No open conversations. New messages show up here." : "Nothing here."}</Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
          <div className="flex flex-col gap-2">
            {rows.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelected(t.id)}
                className={`rounded-xl p-3.5 text-left outline-none transition-colors ${t.id === current ? "bg-primary text-white" : "bg-white shadow-[0_1px_2px_rgba(0,0,0,.05)] hover:bg-field"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <b className="truncate">{t.user?.fullName ?? "Deleted user"}</b>
                  {t.unread > 0 ? (
                    <span className="flex-none rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-white">{t.unread} new</span>
                  ) : (
                    <span className={`flex-none text-[11px] ${t.id === current ? "text-white/70" : "text-muted"}`}>{fmtDateTime(t.lastMessageAt)}</span>
                  )}
                </div>
                <div className={`text-xs ${t.id === current ? "text-white/80" : "text-muted"}`}>
                  {t.company.name}
                  {t.user?.role ? ` · ${ROLE_LABEL[t.user.role]}` : ""}
                </div>
                {t.last && (
                  <p className={`mt-1.5 line-clamp-2 text-sm ${t.id === current ? "text-white/90" : "text-ink"}`}>
                    {t.last.fromSupport ? "You: " : ""}
                    {t.last.body}
                  </p>
                )}
              </button>
            ))}
          </div>
          {current && <Conversation key={current} id={current} onChanged={list.reload} />}
        </div>
      )}
    </>
  );
}

function Conversation({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useApi<ThreadDetail>(`/platform/support/threads/${id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (t.error) return <ErrorState error={t.error} onRetry={t.reload} />;
  if (!t.data) return <Loading />;
  const d = t.data;

  async function setStatus(status: "open" | "solved") {
    setBusy(true);
    setError(null);
    try {
      await api(`/platform/support/threads/${id}/status`, { method: "POST", body: { status } });
      t.reload();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-[min(640px,calc(100vh-14rem))] flex-col overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(0,0,0,.05)]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-4">
        <div className="min-w-0">
          <b className="text-base text-navy">{d.user?.fullName ?? "Deleted user"}</b>
          <div className="text-xs text-muted">
            {d.user?.email}
            {d.user?.role ? ` · ${ROLE_LABEL[d.user.role]}` : ""}
            {d.company && (
              <>
                {" · "}
                <Link className="font-semibold text-info hover:underline" href={`/platform/companies/${d.company.id}`}>
                  {d.company.name}
                </Link>
              </>
            )}
          </div>
          {d.user && !d.user.isActive && <span className="text-xs text-danger">This account is deactivated</span>}
        </div>
        <div className="flex items-center gap-2">
          {d.status === "open" ? <Chip tone="warn">Open</Chip> : <Chip tone="success">Solved</Chip>}
          {d.status === "open" ? (
            <Button variant="secondary" className="h-9" icon="check" busy={busy} onClick={() => setStatus("solved")}>
              Mark as solved
            </Button>
          ) : (
            <Button variant="secondary" className="h-9" busy={busy} onClick={() => setStatus("open")}>
              Reopen
            </Button>
          )}
        </div>
      </div>
      {error && <p className="px-4 pt-2 text-xs text-danger">{error}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <MessageList messages={d.messages} mine={(m) => m.fromSupport} empty="No messages yet." />
      </div>
      <Composer
        placeholder={`Answer ${d.user?.fullName ?? ""}…`}
        onSend={async (body) => {
          await api(`/platform/support/threads/${id}/messages`, { method: "POST", body: { body } });
          t.reload();
          onChanged();
        }}
      />
    </div>
  );
}
