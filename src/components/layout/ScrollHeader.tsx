"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Nothing happens for the first few pixels, so a nudge does not disturb the bar. */
const START_AT = 64;

/**
 * How long the change takes, as a share of the viewport height, clamped so it
 * always completes well within one screen — short pages included.
 */
const TRAVEL_SCREENS = 0.32;
const TRAVEL_MIN = 160;
const TRAVEL_MAX = 320;

/** The text turns white from here on. */
const LIGHT_TEXT_AT = 0.2;

const FOLLOW_RATE = 13;

/**
 * Publishes the scroll as --bar-p (0 to 1) on the header, eased so the logo
 * does not jump with the mouse wheel. Set here and not on <html>, which
 * restyled the whole page on every frame.
 */
export function ScrollHeader({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const header = ref.current;
    if (!header) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = 0;
    let travel = 1;
    let current = -1;

    const calculateTravel = () => {
      const scrollable = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
      travel = Math.max(
        Math.min(window.innerHeight * TRAVEL_SCREENS, TRAVEL_MAX, scrollable * 0.45),
        Math.min(TRAVEL_MIN, scrollable),
      );
    };

    const step = (now: number) => {
      const target = Math.min(Math.max((window.scrollY - START_AT) / travel, 0), 1);
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 1 / 60;
      const next = current < 0 || reduced ? target : target + (current - target) * Math.exp(-FOLLOW_RATE * dt);
      const arrived = Math.abs(next - target) < 0.0008;

      current = arrived ? target : next;
      last = arrived ? 0 : now;
      header.style.setProperty("--bar-p", current.toFixed(4));
      const scrolled = String(current > LIGHT_TEXT_AT);
      if (header.dataset.scrolled !== scrolled) header.dataset.scrolled = scrolled;
      frame = arrived ? 0 : window.requestAnimationFrame(step);
    };

    const follow = () => {
      if (frame === 0) frame = window.requestAnimationFrame(step);
    };
    const onResize = () => {
      calculateTravel();
      follow();
    };

    calculateTravel();
    follow();
    window.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      window.removeEventListener("scroll", follow);
      window.removeEventListener("resize", onResize);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <header ref={ref} className={className}>
      {children}
    </header>
  );
}
