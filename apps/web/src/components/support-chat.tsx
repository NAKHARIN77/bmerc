"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { fmtDateTime } from "@/lib/format";
import { Icon } from "@/components/icons";
import { useDraggableDock } from "@/components/draggable-dock";

// In-app support for company staff (owner's request 2026-12-04): one conversation with the BMERC team, answered
// in the platform owner's Support inbox. Nothing goes by email. Each person sees only their own messages.

export interface SupportMessage {
  id: string;
  fromSupport: boolean;
  body: string;
  createdAt: string;
}
interface Thread {
  status: "open" | "solved" | null;
  messages: SupportMessage[];
  unread: number;
}

/** Message bubbles: the reader's own on the right, the other side on the left. */
export function MessageList({ messages, mine, empty }: { messages: SupportMessage[]; mine: (m: SupportMessage) => boolean; empty: string }) {
  const end = useRef<HTMLDivElement>(null);
  // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect may only return a cleanup function.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);
  if (!messages.length) return <p className="px-2 py-8 text-center text-sm text-muted">{empty}</p>;
  return (
    <div className="flex flex-col gap-2.5">
      {messages.map((m) => {
        const own = mine(m);
        return (
          <div key={m.id} className={`flex flex-col ${own ? "items-end" : "items-start"}`}>
            {!own && m.fromSupport && <span className="mb-0.5 px-1 text-[11px] font-semibold text-info">BMERC support</span>}
            <div className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${own ? "rounded-br-md bg-primary text-white" : "rounded-bl-md bg-field text-ink"}`}>
              {m.body}
            </div>
            <span className="mt-0.5 px-1 text-[10px] text-muted">{fmtDateTime(m.createdAt)}</span>
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}

/** Text box with Send; Enter sends, Shift+Enter starts a new line. */
export function Composer({ onSend, placeholder }: { onSend: (text: string) => Promise<void>; placeholder: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSend(body);
      setText("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="border-t border-line p-3">
      {error && <p className="mb-2 text-xs text-danger">{error}</p>}
      <div className="flex items-end gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          rows={2}
          maxLength={2000}
          placeholder={placeholder}
          aria-label="Message"
          className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl border-0 bg-field px-3 py-2.5 text-sm text-ink outline-none placeholder:text-neutral focus:ring-2 focus:ring-info/40"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          aria-label="Send"
          className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-primary text-white outline-none transition-colors hover:bg-navy disabled:opacity-50"
        >
          <Icon name="send" size={18} />
        </button>
      </div>
    </form>
  );
}

/**
 * The Support tab on the right edge (owner's request 2026-12-11): tucked in so only its icon shows and it covers
 * nothing, it slides out on hover or keyboard focus, and stays out while Support is open or it is being moved.
 */
const edgeTab = (out: boolean) =>
  `relative flex h-12 items-center gap-2 whitespace-nowrap rounded-l-full bg-primary pl-3.5 pr-5 text-white shadow-[0_6px_18px_rgba(2,36,72,.3)] outline-none transition-[transform,background-color] duration-200 ease-out hover:translate-x-0 hover:bg-navy focus-visible:translate-x-0 focus-visible:ring-4 focus-visible:ring-info/40 ${out ? "translate-x-0" : "translate-x-[calc(100%-2.75rem)]"}`;

/** The Support button, bottom right of every page for company staff. Not shown to the platform owner. */
export function SupportChat() {
  const [open, setOpen] = useState(false);
  const unread = useApi<{ count: number }>("/support/unread");
  const thread = useApi<Thread>(open ? "/support/thread" : null);
  const count = unread.data?.count ?? 0;
  const dock = useDraggableDock("bottom-24");

  // Opening the panel (or an answer arriving while it is open) marks the answers read.
  const toRead = open ? (thread.data?.unread ?? 0) : 0;
  useEffect(() => {
    if (toRead > 0) void api("/support/read", { method: "POST" }).catch(() => undefined);
  }, [toRead]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  return (
    <div className={`${dock.containerClass} z-40 gap-3 print:hidden`} style={dock.containerStyle}>
      {open && (
        <div role="dialog" aria-label="Support team" className="mr-4 flex h-[560px] w-[calc(100vw-2rem)] max-w-[380px] flex-col sm:mr-6 overflow-hidden rounded-2xl border border-line bg-white shadow-[0_16px_48px_rgba(2,36,72,.22)]" style={{ maxHeight: dock.panelMaxHeight }}>
          <div className="flex items-start gap-3 border-b border-line p-4">
            <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-[#e6f0f8] text-info" aria-hidden="true">
              <Icon name="headset" size={22} />
            </span>
            <div className="min-w-0 flex-1">
              <b className="text-base text-navy">Support team</b>
              <p className="mt-0.5 text-[13px] leading-snug text-muted">Help with your account, payments and the website</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-muted outline-none hover:bg-field hover:text-navy" aria-label="Close">
              <Icon name="close" size={18} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {thread.error ? (
              <p className="text-sm text-danger">{errorMessage(thread.error)}</p>
            ) : !thread.data ? (
              <p className="text-sm text-muted">Loading…</p>
            ) : (
              <>
                <MessageList messages={thread.data.messages} mine={(m) => !m.fromSupport} empty="Write to the BMERC team. Your messages stay private, and you see the answer here." />
                {thread.data.status === "solved" && <p className="mt-3 text-center text-xs text-muted">Marked as solved. Write again if you still need help.</p>}
              </>
            )}
          </div>
          <Composer
            placeholder="Write your message…"
            onSend={async (body) => {
              await api("/support/messages", { method: "POST", body: { body } });
              thread.reload();
            }}
          />
        </div>
      )}
      <button
        type="button"
        {...dock.buttonProps}
        onClick={() => !dock.isDragClick() && setOpen((v) => !v)}
        title="Support. Press and hold to move it up or down."
        aria-expanded={open}
        aria-label={open ? "Close support" : count ? `Support, ${count} new answers` : "Support"}
        className={`${edgeTab(open || dock.dragging)} ${dock.dragging ? "cursor-grabbing" : ""}`}
      >
        <Icon name={open ? "chevronDown" : "headset"} size={22} />
        <span className="text-sm font-semibold">{open ? "Close" : "Support"}</span>
        {!open && count > 0 && (
          <span className="absolute -left-1.5 -top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-danger px-1.5 text-xs font-bold text-white ring-2 ring-white">{count}</span>
        )}
      </button>
    </div>
  );
}

/**
 * The Support button on the public home page. Writing needs an account, so a visitor is asked to log in first;
 * after logging in, the same button in the app opens their conversation.
 */
export function LandingSupport() {
  const [open, setOpen] = useState(false);
  const dock = useDraggableDock("bottom-24");
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  return (
    <div className={`${dock.containerClass} z-40 gap-3`} style={dock.containerStyle}>
      {open && (
        <div role="dialog" aria-label="Support team" className="mr-4 w-[calc(100vw-2rem)] max-w-[380px] overflow-y-auto sm:mr-6 rounded-2xl border border-line bg-white shadow-[0_16px_48px_rgba(2,36,72,.22)]" style={{ maxHeight: dock.panelMaxHeight }}>
          <div className="flex items-start gap-3 border-b border-line p-4">
            <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-[#e6f0f8] text-info" aria-hidden="true">
              <Icon name="headset" size={22} />
            </span>
            <div className="min-w-0 flex-1">
              <b className="text-base text-navy">Support team</b>
              <p className="mt-0.5 text-[13px] leading-snug text-muted">Help with your account, payments and the website</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-muted outline-none hover:bg-field hover:text-navy" aria-label="Close">
              <Icon name="close" size={18} />
            </button>
          </div>
          <div className="p-4">
            <p className="text-sm leading-relaxed text-ink">Log in to write to our support team. Your messages stay private, and you see the answer here.</p>
            <a href="/login" className="mt-4 flex h-11 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-white outline-none transition-colors hover:bg-navy">
              <Icon name="arrowRight" size={16} /> Log in
            </a>
            <p className="mt-3 text-center text-[13px] text-muted">
              No account yet?{" "}
              <a href="/register" className="font-semibold text-info outline-none hover:underline">
                Register your company
              </a>
            </p>
          </div>
        </div>
      )}
      <button
        type="button"
        {...dock.buttonProps}
        onClick={() => !dock.isDragClick() && setOpen((v) => !v)}
        title="Support. Press and hold to move it up or down."
        aria-expanded={open}
        aria-label={open ? "Close support" : "Support"}
        className={`${edgeTab(open || dock.dragging)} ${dock.dragging ? "cursor-grabbing" : ""}`}
      >
        <Icon name={open ? "chevronDown" : "headset"} size={22} />
        <span className="text-sm font-semibold">{open ? "Close" : "Support"}</span>
      </button>
    </div>
  );
}
