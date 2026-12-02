"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { Alert, Loading } from "@/components/ui";
import { AuthHeading, AuthLink, SetPasswordForm } from "../auth-form";

export function ResetForm() {
  const token = useSearchParams().get("token");
  const [done, setDone] = useState(false);
  // Checked when the page opens, so a used or expired link says so before anyone types a new password.
  const [link, setLink] = useState<{ state: "checking" | "ok" | "bad" | "error"; message?: string }>({ state: "checking" });

  useEffect(() => {
    if (!token) return;
    let live = true;
    api<{ email: string }>(`/auth/reset-links/${encodeURIComponent(token)}`)
      .then(() => live && setLink({ state: "ok" }))
      .catch((e) => live && setLink(e instanceof ApiError && (e.code === "INVALID_TOKEN" || e.code === "VALIDATION_FAILED") ? { state: "bad" } : { state: "error", message: errorMessage(e) }));
    return () => {
      live = false;
    };
  }, [token]);

  if (!token) {
    return (
      <div>
        <AuthHeading title="Reset password" />
        <Alert>This link is missing its code. Open the link from the email again, or ask for a new one.</Alert>
        <AuthLink href="/forgot-password">Send a new link</AuthLink>
      </div>
    );
  }
  if (done) {
    return (
      <div>
        <AuthHeading title="Password changed" subtitle="You were signed out on every device. Log in with the new password." />
        <AuthLink href="/login">Log in</AuthLink>
      </div>
    );
  }
  if (link.state === "checking") return <Loading label="Checking the link…" />;
  if (link.state === "bad") {
    return (
      <div>
        <AuthHeading title="Reset password" />
        <Alert>This link has already been used or has expired. Each link works once, for 1 hour. Ask for a new one.</Alert>
        <AuthLink href="/forgot-password">Send a new link</AuthLink>
      </div>
    );
  }
  return (
    <div>
      <AuthHeading title="Choose a new password" />
      {link.state === "error" && <Alert>{link.message}</Alert>}
      <SetPasswordForm
        submitLabel="Save new password"
        onSubmit={async (password) => {
          await api("/auth/reset-password", { method: "POST", body: { token, password } });
          setDone(true);
        }}
      />
      <AuthLink href="/forgot-password">Send a new link</AuthLink>
    </div>
  );
}
