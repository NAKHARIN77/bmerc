"use client";

import { useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { Alert, Button, Card, ErrorState, Field, Input, Loading, PageHeader } from "@/components/ui";
import { SOCIAL_LABEL, SOCIAL_NETWORKS, SocialIcon, type SocialNetwork } from "@/components/social-icons";

type Links = Partial<Record<SocialNetwork, string>>;

const PLACEHOLDER: Record<SocialNetwork, string> = {
  line: "https://line.me/… or @yourlineid",
  facebook: "https://facebook.com/yourpage",
  instagram: "https://instagram.com/yourname",
  tiktok: "https://tiktok.com/@yourname",
  youtube: "https://youtube.com/@yourchannel",
  x: "https://x.com/yourname",
  whatsapp: "+66 81 234 5678 or https://wa.me/…",
  telegram: "https://t.me/yourname or @yourname",
};

/** Platform owner: BMERC's own social links, shown as icons in the landing page footer. */
export function SocialLinksPage() {
  const links = useApi<Links>("/platform/social-links");
  // Kept here: saving reloads the links, which starts a fresh form.
  const [done, setDone] = useState(false);
  if (links.error) return <ErrorState error={links.error} onRetry={links.reload} />;
  if (!links.data) return <Loading />;
  return <LinksForm key={JSON.stringify(links.data)} saved={links.data} done={done} setDone={setDone} onSaved={links.reload} />;
}

function LinksForm({ saved, done, setDone, onSaved }: { saved: Links; done: boolean; setDone: (v: boolean) => void; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n, String(f.get(n) ?? "").trim() || null]));
    setBusy(true);
    setError(null);
    setFields({});
    setDone(false);
    try {
      await api("/platform/social-links", { method: "PUT", body });
      setDone(true);
      onSaved();
    } catch (err) {
      const byField = err instanceof ApiError ? err.fieldErrors() : {};
      setFields(byField);
      setError(Object.keys(byField).length ? "Some links are not valid. Check the fields marked in red." : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Social links" subtitle="BMERC's own pages, shown as icons in the footer of the public home page. Leave a field empty to hide that icon" />
      <Card className="max-w-[760px]">
        <form onSubmit={submit} autoComplete="off">
          {error && <Alert>{error}</Alert>}
          {done && <Alert tone="success">Saved. The home page footer shows the new links.</Alert>}
          <div className="grid gap-x-4 sm:grid-cols-2">
            {SOCIAL_NETWORKS.map((n) => (
              <Field key={n} label={SOCIAL_LABEL[n]} error={fields[n]}>
                {(id) => (
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-11 w-11 flex-none items-center justify-center rounded-lg bg-field text-navy" aria-hidden="true">
                      <SocialIcon network={n} />
                    </span>
                    <Input id={id} name={n} defaultValue={saved[n] ?? ""} placeholder={PLACEHOLDER[n]} autoComplete="off" spellCheck={false} />
                  </div>
                )}
              </Field>
            ))}
          </div>
          <p className="mb-4 text-xs text-muted">Links open in a new tab. A LINE ID, a WhatsApp number or a Telegram @name is turned into a link when you save.</p>
          <Button type="submit" busy={busy} icon="check">
            Save links
          </Button>
        </form>
      </Card>
    </>
  );
}
