"use client";

import { useEffect, useState } from "react";
import { onToast, type ToastItem } from "@/lib/toast";

const SHOW_MS = { success: 2500, error: 6000 };

/** The notices from toast(), at the bottom centre: a few at most, the same message never twice. */
export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(
    () =>
      onToast((t) => {
        // Several photos uploaded at once say "Photo uploaded" once, not five times.
        setItems((list) => [...list.filter((x) => x.message !== t.message), t].slice(-3));
        setTimeout(() => setItems((list) => list.filter((x) => x.id !== t.id)), SHOW_MS[t.tone]);
      }),
    [],
  );

  return (
    <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-0 bottom-5 z-[100] flex flex-col items-center gap-2 px-4 print:hidden">
      {items.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-lg ${t.tone === "error" ? "bg-danger" : "bg-navy"}`}
        >
          <span aria-hidden className={`flex h-5 w-5 flex-none items-center justify-center rounded-full text-xs ${t.tone === "error" ? "bg-white text-danger" : "bg-success text-white"}`}>
            {t.tone === "error" ? "!" : "✓"}
          </span>
          <span>{t.message}</span>
          <button type="button" aria-label="Close" className="ml-1 opacity-70 hover:opacity-100" onClick={() => setItems((list) => list.filter((x) => x.id !== t.id))}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
