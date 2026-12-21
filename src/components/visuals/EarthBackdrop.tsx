"use client";

import { useEffect, useRef } from "react";
import styles from "./EarthBackdrop.module.css";

const MAX_SCREENS = 6;
/** Drift per screen scrolled. */
const RISE = 0.05;
const TURN = 0.05;
const FOLLOW_RATE = 8;

/**
 * Fixed Earth map behind the page, it drifts with the scroll. The dark theme
 * adds the stars. Only moved with transform, so it never repaints.
 */
export function EarthBackdrop() {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    let last = 0;
    let current = 0;

    const step = (now: number) => {
      const target = Math.min(window.scrollY / Math.max(window.innerHeight, 1), MAX_SCREENS);
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 1 / 60;
      const next = target + (current - target) * Math.exp(-FOLLOW_RATE * dt);
      const arrived = Math.abs(next - target) < 0.0005;

      current = arrived ? target : next;
      last = arrived ? 0 : now;
      const x = -current * TURN * window.innerWidth;
      const y = -current * RISE * window.innerHeight;
      layer.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      frame = arrived ? 0 : window.requestAnimationFrame(step);
    };

    const follow = () => {
      if (frame === 0) frame = window.requestAnimationFrame(step);
    };

    follow();
    window.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("resize", follow, { passive: true });

    return () => {
      window.removeEventListener("scroll", follow);
      window.removeEventListener("resize", follow);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className={styles.backdrop} aria-hidden="true">
      <div className={styles.layer} ref={layerRef} />
      <div className={styles.veil} />
      <div className={styles.stars} />
      <div className={styles.twinkle} />
    </div>
  );
}
