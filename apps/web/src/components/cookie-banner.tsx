"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CONSENT_CHANGED, OPEN_COOKIE_SETTINGS, readConsent, saveConsent } from "@/lib/cookie-consent";
import { Icon } from "@/components/icons";

const subscribe = (cb: () => void) => {
  window.addEventListener(CONSENT_CHANGED, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(CONSENT_CHANGED, cb);
    window.removeEventListener("storage", cb);
  };
};
// "unset" until the visitor chooses; "server" while rendering on the server, so nothing shows before the browser knows.
const snapshot = () => {
  const c = readConsent();
  return c ? (c.analytics ? "all" : "necessary") : "unset";
};

const btn = "inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold transition-colors";

/** Cookie notice, bottom left on every page until the visitor chooses. "Cookie settings" in a footer opens it again. */
export function CookieBanner() {
  const choice = useSyncExternalStore(subscribe, snapshot, () => "server");
  const [reopened, setReopened] = useState(false);
  const [custom, setCustom] = useState(false);
  const [analytics, setAnalytics] = useState(false);

  useEffect(() => {
    const open = () => {
      setAnalytics(readConsent()?.analytics ?? false);
      setCustom(true);
      setReopened(true);
    };
    window.addEventListener(OPEN_COOKIE_SETTINGS, open);
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS, open);
  }, []);

  if (choice === "server" || (choice !== "unset" && !reopened)) return null;
  const done = (allowAnalytics: boolean) => {
    saveConsent(allowAnalytics);
    setReopened(false);
    setCustom(false);
  };

  return (
    <div role="dialog" aria-label="Cookies on this site" className="fixed inset-x-3 bottom-3 z-[60] print:hidden sm:inset-x-auto sm:bottom-5 sm:left-5 sm:w-[520px]">
      <div className="rounded-2xl border border-line bg-white p-5 shadow-[0_12px_40px_rgba(2,36,72,.18)]">
        <div className="flex gap-4">
          <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-[#e6f0f8] text-info" aria-hidden="true">
            <Icon name="cookie" size={22} />
          </span>
          <div className="min-w-0">
            <b className="text-base text-navy">Cookies on this site</b>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              We use necessary cookies to keep you logged in and the site working. Optional cookies to see how the site is used are only turned on if you allow them.{" "}
              <Link href="/privacy#cookies" className="font-semibold text-info underline-offset-2 hover:underline">
                Privacy policy
              </Link>
            </p>
          </div>
        </div>

        {custom && (
          <div className="mt-4 flex flex-col gap-2.5">
            <Choice title="Necessary" text="Sign-in and security. The site cannot work without them." on locked />
            <Choice title="Analytics" text="Help us see which pages are used, so we can improve them." on={analytics} onToggle={() => setAnalytics((v) => !v)} />
          </div>
        )}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {custom ? (
            <button type="button" className={`${btn} bg-primary text-white hover:bg-navy`} onClick={() => done(analytics)}>
              Save choices
            </button>
          ) : (
            <button type="button" className={`${btn} text-navy hover:bg-field`} onClick={() => (setAnalytics(false), setCustom(true))}>
              Customize
            </button>
          )}
          <button type="button" className={`${btn} border border-line bg-white text-navy hover:bg-field`} onClick={() => done(false)}>
            Reject all
          </button>
          <button type="button" className={`${btn} bg-primary text-white hover:bg-navy`} onClick={() => done(true)}>
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}

function Choice({ title, text, on, locked, onToggle }: { title: string; text: string; on: boolean; locked?: boolean; onToggle?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl bg-field px-4 py-3">
      <div className="min-w-0">
        <b className="text-sm text-navy">{title}</b>
        <p className="mt-0.5 text-xs text-muted">{text}</p>
      </div>
      {locked ? (
        <span className="flex-none text-xs font-semibold text-success">Always on</span>
      ) : (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={title}
          onClick={onToggle}
          className={`relative h-6 w-11 flex-none rounded-full transition-colors ${on ? "bg-info" : "bg-[#c4c9d4]"}`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
        </button>
      )}
    </div>
  );
}
