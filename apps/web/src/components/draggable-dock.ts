"use client";

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";

// The Support button sits tucked into the right edge of the screen (owner's request 2026-12-11), so it covers as
// little as possible. It can be moved up or down (owner's request 2026-12-08): press and hold, then drag. A short tap
// still opens Support. The height is remembered in this browser and kept inside the screen; the panel opens toward
// the middle.

const HOLD_MS = 300;
const MOVE_CANCEL_PX = 8;
const MARGIN = 8;
const PANEL_GAP = 12; // gap-3 between the button and its panel
// The top bar (h-16) stays clear, so the button never covers Change password or Log out.
const TOP_MIN = 64 + MARGIN;
const STORAGE_KEY = "bmerc.supportButtonPos";

type Pos = { x: number; y: number }; // top-left of the button, in px from the top-left of the window

export function useDraggableDock(defaultClass: string) {
  const btn = useRef<HTMLButtonElement>(null);
  // The button's size and the window size are kept with the place, so rendering never reads the ref.
  const [pos, setPos] = useState<(Pos & { w: number; h: number; vw: number; vh: number }) | null>(null);
  const [dragging, setDragging] = useState(false);
  const posRef = useRef<Pos | null>(null);
  const skipClick = useRef(false);
  const press = useRef<{ timer?: number; sx: number; sy: number; dx: number; dy: number }>({ sx: 0, sy: 0, dx: 0, dy: 0 });

  const clamp = (p: Pos): Pos => {
    const w = btn.current?.offsetWidth ?? 130;
    const h = btn.current?.offsetHeight ?? 56;
    return {
      x: window.innerWidth - w, // always against the right edge
      y: Math.min(Math.max(TOP_MIN, p.y), Math.max(TOP_MIN, window.innerHeight - h - MARGIN)),
    };
  };
  const place = (p: Pos | null) => {
    posRef.current = p;
    setPos(
      p && {
        ...p,
        w: btn.current?.offsetWidth ?? 130,
        h: btn.current?.offsetHeight ?? 56,
        vw: window.innerWidth,
        vh: window.innerHeight,
      },
    );
  };

  useEffect(() => {
    // Read the saved place after the first paint (the button has its size by then).
    const frame = window.requestAnimationFrame(() => {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
        if (typeof saved?.x === "number" && typeof saved?.y === "number") place(clamp(saved));
      } catch {
        // A broken saved value just means the default corner.
      }
    });
    const onResize = () => posRef.current && place(clamp(posRef.current));
    window.addEventListener("resize", onResize);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  function startDrag() {
    setDragging(true);
    navigator.vibrate?.(15);
    const move = (e: PointerEvent) => {
      e.preventDefault();
      place(clamp({ x: e.clientX - press.current.dx, y: e.clientY - press.current.dy }));
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDragging(false);
      skipClick.current = true; // the click that follows the release is not a tap
      if (posRef.current) localStorage.setItem(STORAGE_KEY, JSON.stringify(posRef.current));
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  const cancelHold = () => window.clearTimeout(press.current.timer);

  const buttonProps = {
    ref: btn,
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      const r = e.currentTarget.getBoundingClientRect();
      press.current = { sx: e.clientX, sy: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top };
      skipClick.current = false;
      cancelHold();
      press.current.timer = window.setTimeout(startDrag, HOLD_MS);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => {
      // Moving before the hold finishes is not a drag (and on a phone, lets the page behave normally).
      if (!dragging && Math.hypot(e.clientX - press.current.sx, e.clientY - press.current.sy) > MOVE_CANCEL_PX) cancelHold();
    },
    onPointerUp: cancelHold,
    onPointerLeave: () => !dragging && cancelHold(),
    onPointerCancel: cancelHold,
    onContextMenu: (e: ReactMouseEvent) => e.preventDefault(), // long press on a phone should not open a menu
    style: { touchAction: "none", WebkitTouchCallout: "none", userSelect: "none" } as CSSProperties,
  };

  /** True when this click ends a drag and should not open or close the panel. */
  const isDragClick = () => {
    if (!skipClick.current) return false;
    skipClick.current = false;
    return true;
  };

  // Where the button and its panel go: on the right edge, low on the screen until moved up or down.
  let containerClass = `fixed right-0 ${defaultClass} flex flex-col items-end`;
  let containerStyle: CSSProperties | undefined;
  // The panel may only be as tall as the room between the button and the window edge it opens toward,
  // so its top (or bottom) is never cut off. Default place: bottom-24 (96px) with a button about 56px tall.
  let panelMaxHeight = `calc(100dvh - ${96 + 56 + PANEL_GAP + MARGIN}px)`;
  if (pos) {
    const { h, vh } = pos;
    const top = pos.y + h / 2 < vh / 2;
    containerClass = `fixed right-0 flex ${top ? "flex-col-reverse" : "flex-col"} items-end`;
    containerStyle = top ? { top: pos.y } : { bottom: vh - pos.y - h };
    panelMaxHeight = top ? `calc(100dvh - ${pos.y + h + PANEL_GAP + MARGIN}px)` : `${Math.max(0, pos.y - PANEL_GAP - TOP_MIN)}px`;
  }

  return { buttonProps, isDragClick, dragging, containerClass, containerStyle, panelMaxHeight };
}
