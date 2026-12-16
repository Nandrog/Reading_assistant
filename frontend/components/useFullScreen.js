"use client";
// The book on the whole screen, with magnification.
// Keys: Esc closes, + and - zoom, 0 shows the whole page, left and right turn pages, space pauses, s skips a picture.
import { useCallback, useEffect, useRef, useState } from "react";

const ZOOMS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function useFullScreen(scroller, actions) {
  const root = useRef(null);
  const [on, setOn] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [tools, setTools] = useState(true); // the floating buttons show only when you ask for them
  const latest = useRef(actions);
  latest.current = actions;

  const magnify = useCallback((step) => {
    setZoom((z) => (step === 0 ? 1 : ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + step))]));
  }, []);

  const enter = useCallback(() => {
    setOn(true);
    // Also hides the browser's own bars. Phones without this still get the book over the whole page.
    root.current?.requestFullscreen?.().catch(() => {});
  }, []);

  const leave = useCallback(() => {
    setOn(false);
    setZoom(1);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    if (!on) return undefined;
    let timer;
    const show = () => {
      setTools(true);
      clearTimeout(timer);
      timer = setTimeout(() => setTools(false), 2000);
    };
    const key = (event) => {
      if (event.key === "Tab") show(); // the other keys work without bringing the buttons up
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Escape") leave();
      else if (event.key === "+" || event.key === "=") magnify(1);
      else if (event.key === "-") magnify(-1);
      else if (event.key === "0") magnify(0);
      else if (event.key === "ArrowLeft") latest.current.flip(-1);
      else if (event.key === "ArrowRight") latest.current.flip(1);
      else if (event.key === "s") latest.current.onSkipPicture?.();
      else if (event.key === " " && event.target.tagName !== "BUTTON") latest.current.onToggle?.();
      else return;
      event.preventDefault();
    };
    // The browser handles Esc itself in true full screen; follow it out.
    const changed = () => !document.fullscreenElement && leave();
    const wheel = (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault(); // magnify the book, not the whole web page
      magnify(event.deltaY < 0 ? 1 : -1);
    };
    const box = scroller.current;
    show();
    window.addEventListener("keydown", key);
    window.addEventListener("pointermove", show);
    window.addEventListener("pointerdown", show);
    document.addEventListener("fullscreenchange", changed);
    box?.addEventListener("wheel", wheel, { passive: false });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointermove", show);
      window.removeEventListener("pointerdown", show);
      document.removeEventListener("fullscreenchange", changed);
      box?.removeEventListener("wheel", wheel);
    };
  }, [on, leave, magnify, scroller]);

  return { root, on, zoom, tools, enter, leave, magnify };
}
