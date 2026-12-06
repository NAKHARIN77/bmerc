import type { Metadata } from "next";
import { OrdersPage } from "./orders-page";

export const metadata: Metadata = { title: "Orders" };

// Content waits for the signed-in user (loaded in the browser), so it cannot be instant. See (app)/layout.tsx.
export const instant = false;

export default function Page() {
  return <OrdersPage />;
}
