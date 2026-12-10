"use client";

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";

// The Support button can be moved (owner's request 2026-12-08): press and hold, then drag. A short tap still opens
// Support. The place is remembered in this browser and kept inside the screen; the panel opens toward the middle.

const HOLD_MS = 300;
const MOVE_CANCEL_PX = 8;
const MARGIN = 8;
const STORAGE_KEY = "bmerc.supportButtonPos";

type Pos = { x: number; y: number }; // top-left of the button, in px from the top-left of the window

export function useDraggableDock(defaultClass: string) {
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [dragging, setDragging] = useState(false);
  const posRef = useRef<Pos | null>(null);
  const skipClick = useRef(false);
  const press = useRef<{ timer?: number; sx: number; sy: number; dx: number; dy: number }>({ sx: 0, sy: 0, dx: 0, dy: 0 });

  const clamp = (p: Pos): Pos => {
    const w = btn.current?.offsetWidth ?? 130;
    const h = btn.current?.offsetHeight ?? 56;
    return {
      x: Math.min(Math.max(MARGIN, p.x), Math.max(MARGIN, window.innerWidth - w - MARGIN)),
      y: Math.min(Math.max(MARGIN, p.y), Math.max(MARGIN, window.innerHeight - h - MARGIN)),
    };
  };
  const place = (p: Pos | null) => {
    posRef.current = p;
    setPos(p);
  };

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
      if (typeof saved?.x === "number" && typeof saved?.y === "number") place(clamp(saved));
    } catch {
      // A broken saved value just means the default corner.
    }
    const onResize = () => posRef.current && place(clamp(posRef.current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // Where the button and its panel go. Until moved, the usual bottom-right corner.
  let containerClass = `fixed ${defaultClass} flex flex-col items-end`;
  let containerStyle: CSSProperties | undefined;
  if (pos) {
    const w = btn.current?.offsetWidth ?? 130;
    const h = btn.current?.offsetHeight ?? 56;
    const left = pos.x + w / 2 < window.innerWidth / 2;
    const top = pos.y + h / 2 < window.innerHeight / 2;
    containerClass = `fixed flex ${top ? "flex-col-reverse" : "flex-col"} ${left ? "items-start" : "items-end"}`;
    containerStyle = {
      ...(left ? { left: pos.x } : { right: window.innerWidth - pos.x - w }),
      ...(top ? { top: pos.y } : { bottom: window.innerHeight - pos.y - h }),
    };
  }

  return { buttonProps, isDragClick, dragging, containerClass, containerStyle };
}
