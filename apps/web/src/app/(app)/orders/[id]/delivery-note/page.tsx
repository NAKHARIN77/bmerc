import type { Metadata } from "next";
import { DeliveryNotePage } from "@/components/order-papers";

export const metadata: Metadata = { title: "Delivery note" };

// Content waits for the signed-in user (loaded in the browser), so it cannot be instant. See (app)/layout.tsx.
export const instant = false;

export default function Page() {
  return <DeliveryNotePage />;
}
