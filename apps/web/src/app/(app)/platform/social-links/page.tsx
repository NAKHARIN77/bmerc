import type { Metadata } from "next";
import { SocialLinksPage } from "./social-links-page";

export const metadata: Metadata = { title: "Social links" };

// Content waits for the signed-in user (loaded in the browser), so it cannot be instant. See (app)/layout.tsx.
export const instant = false;

export default function Page() {
  return <SocialLinksPage />;
}
