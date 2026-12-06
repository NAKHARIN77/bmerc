import { redirect } from "next/navigation";

// Receiving devices moved to orders (2026-12-06): one order holds every item a customer sent.
// Old links and bookmarks land on the new form with the same customer and site picked.

// Nothing is drawn here (it only redirects), so there is no instant navigation to check.
export const instant = false;

export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const sp = await searchParams;
  const keep = new URLSearchParams();
  for (const k of ["customer", "site"]) {
    const v = sp[k];
    if (typeof v === "string") keep.set(k, v);
  }
  redirect(`/orders/new${keep.size ? `?${keep}` : ""}`);
}
