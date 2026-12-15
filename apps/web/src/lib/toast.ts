"use client";

// Short notices after an action, across the whole site (owner's request 2026-12-16): "Saved", "Status updated",
// or what went wrong. api() raises one after every change; a page may also call toast() itself.

export type ToastTone = "success" | "error";
export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

const TOAST_EVENT = "bmerc:toast";
let next = 1;

export function toast(message: string, tone: ToastTone = "success") {
  if (typeof window === "undefined" || !message) return;
  window.dispatchEvent(new CustomEvent<ToastItem>(TOAST_EVENT, { detail: { id: next++, message, tone } }));
}

export function onToast(fn: (t: ToastItem) => void) {
  const h = (e: Event) => fn((e as CustomEvent<ToastItem>).detail);
  window.addEventListener(TOAST_EVENT, h);
  return () => window.removeEventListener(TOAST_EVENT, h);
}

// Calls made in the background, not by a press: no notice.
const SILENT = [/^\/auth\//, /^\/part-requests\/news\/seen/, /^\/support\/read/, /\/label\/code$/];

// What a change did, by its path. First match wins; the method decides the rest.
const MESSAGES: Array<[RegExp, string, string?]> = [
  [/\/transition$/, "Status updated"],
  [/\/assign$/, "Technician assigned"],
  [/\/label\/printed$/, "Marked as printed"],
  [/^\/orders\/[^/]+\/return$/, "Returned to customer"],
  [/^\/orders\/[^/]+\/items$/, "Item added to the order"],
  [/^\/orders$/, "Order created", "POST"],
  [/\/photos$/, "Photo uploaded", "POST"],
  [/\/chip-maps$/, "Chip map added", "POST"],
  [/\/chip-maps\/[^/]+$/, "Chip map saved", "PUT"],
  [/\/tests$/, "Test saved", "POST"],
  [/\/part-requests$/, "Request sent", "POST"],
  [/\/approve$/, "Request approved"],
  [/^\/part-requests\/[^/]+\/reject$/, "Request rejected"],
  [/\/cancel$/, "Cancelled"],
  [/\/payments$/, "Payment recorded"],
  [/\/void$/, "Invoice voided"],
  [/\/mark-paid$/, "Marked as paid"],
  [/\/resend-invite$/, "Invite sent"],
  [/\/messages$/, "Message sent"],
  [/\/deactivate$/, "Deactivated"],
  [/\/activate$/, "Activated"],
  [/\/suspend$/, "Suspended"],
  [/\/stock\/transfers$/, "Transfer created", "POST"],
  [/\/receive$/, "Received into stock"],
  [/\/(slip|wire-slip|crypto-slip)$/, "Sent"],
  [/^\/me\/password$/, "Password changed"],
];

/** The notice for a change that went through, or null when the call should stay quiet. */
export function successMessage(method: string, path: string): string | null {
  const p = path.split("?")[0];
  if (SILENT.some((r) => r.test(p))) return null;
  for (const [r, msg, only] of MESSAGES) if (r.test(p) && (!only || only === method)) return msg;
  return method === "DELETE" ? "Deleted" : "Saved";
}

export const isSilent = (path: string) => SILENT.some((r) => r.test(path.split("?")[0]));
