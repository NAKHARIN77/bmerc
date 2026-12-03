import type { Metadata } from "next";
import { DeviceByQr } from "./device-by-qr";

export const metadata: Metadata = { title: "Device history" };

// Content waits for the signed-in user (loaded in the browser), so it cannot be instant. See (app)/layout.tsx.
export const instant = false;

/** A scanned QR label: the device's history, looked up by its code in one request. */
export default function Page() {
  return <DeviceByQr />;
}
