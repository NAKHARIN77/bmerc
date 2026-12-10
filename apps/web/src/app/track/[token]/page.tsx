import type { Metadata } from "next";
import { Suspense } from "react";
import { TrackPage } from "./track-page";

// The customer's tracking page (owner's feedback 2026-12-09, item 7): opened from the email, no login.
// The link is a secret, so search engines must not list it and other sites must not see it in the referrer.
export const metadata: Metadata = {
  title: "Repair tracking",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// The token comes from the URL at request time (like the work-order pages).
export const instant = false;

export default function Page() {
  // useParams in the page needs a Suspense boundary here: this route sits outside the (app) layout.
  return (
    <Suspense>
      <TrackPage />
    </Suspense>
  );
}
