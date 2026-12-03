"use client";

// The visitor's cookie choice (2026-12-04). BMERC sets only the cookies needed to sign in; anything optional
// (for example analytics, if added later) must check `optionalCookiesAllowed()` first and stay off otherwise.

export interface CookieConsent {
  /** Always true: sign-in and security cookies cannot be turned off. */
  necessary: true;
  /** Cookies that show how the site is used. Off unless the visitor allows them. */
  analytics: boolean;
  /** When the choice was made (ISO date). */
  at: string;
}

const KEY = "bmerc_cookie_consent";
/** Fired on window when the choice changes or the settings are asked for again (footer link). */
export const CONSENT_CHANGED = "bmerc:cookie-consent";
export const OPEN_COOKIE_SETTINGS = "bmerc:cookie-settings";

export function readConsent(): CookieConsent | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<CookieConsent>;
    return typeof v.analytics === "boolean" ? { necessary: true, analytics: v.analytics, at: String(v.at ?? "") } : null;
  } catch {
    return null;
  }
}

export function saveConsent(analytics: boolean) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ necessary: true, analytics, at: new Date().toISOString() }));
  } catch {
    // Private mode or blocked storage: the banner simply shows again next visit.
  }
  window.dispatchEvent(new Event(CONSENT_CHANGED));
}

export const optionalCookiesAllowed = () => readConsent()?.analytics === true;

/** Opens the cookie settings again (the "Cookie settings" link in footers). */
export const openCookieSettings = () => window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS));
