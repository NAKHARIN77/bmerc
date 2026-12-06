import type { Metadata } from "next";
import { NewOrderPage } from "./new-order-page";

export const metadata: Metadata = { title: "New order" };

// Content waits for the signed-in user (loaded in the browser), so it cannot be instant. See (app)/layout.tsx.
export const instant = false;

export default function Page() {
  return <NewOrderPage />;
}
