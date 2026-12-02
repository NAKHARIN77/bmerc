"use client";

import { usePathname } from "next/navigation";
import { Fragment, type ReactNode } from "react";

/**
 * Starts every page fresh when you open it.
 * With cacheComponents, Next.js keeps recently visited pages alive in the background (React Activity) and shows them
 * again as they were: a form you had saved came back still "Working…", with the old values and messages. Keying the
 * page area on the path remounts it on each visit, so forms open empty and buttons ready, as they always did.
 */
export function FreshPage({ children }: { children: ReactNode }) {
  return <Fragment key={usePathname()}>{children}</Fragment>;
}
