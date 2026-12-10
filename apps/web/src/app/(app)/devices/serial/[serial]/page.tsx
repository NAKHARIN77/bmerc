import type { Metadata } from "next";
import { BoardHistoryPage } from "./board-history-page";

export const metadata: Metadata = { title: "Board repair history" };

// Content waits for the signed-in user (loaded in the browser), so it cannot be instant. See (app)/layout.tsx.
export const instant = false;

/** A board's repair history by serial number: opened from a scanned factory barcode, a search or a warning. */
export default function Page() {
  return <BoardHistoryPage />;
}
