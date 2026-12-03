import { redirect } from "next/navigation";

// Moved into Payments (payment channels), 2026-12-04.
export default function Page() {
  redirect("/platform/payments");
}
