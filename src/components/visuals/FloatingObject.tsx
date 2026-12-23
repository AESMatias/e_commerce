"use client";

import { useEffect, useRef } from "react";
import { cx } from "@/lib/cx";
import styles from "./FloatingObject.module.css";

type FloatingObjectProps = {
  name: "robot" | "parcel";
  className?: string;
};

// Sheets in /public/objects: 32 renders, 8 per row
const COLUMNS = 8;
const FRAMES = 32;
const FOLLOW_RATE = 7;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * The robot and the parcel. Each one is a strip of 3D renders: the robot
 * turns to look at the pointer, the parcel opens as it scrolls into view.
 */
export function FloatingObject({ name, className }: FloatingObjectProps) {
  const ref = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    const sheet = sheetRef.current;
    if (!element || !sheet) return;

    let pointerX: number | null = null;
    let visible = false;
    let shown = -1;
    let current = name === "robot" ? 0.8 : 0;
    let last = 0;
    let request = 0;

    const target = () => {
      const box = element.getBoundingClientRect();
      if (name === "parcel") return clamp((window.innerHeight * 0.92 - box.top) / (window.innerHeight * 0.55), 0, 1);
      if (pointerX !== null) return clamp(0.5 + (pointerX - box.left - box.width / 2) / (window.innerWidth * 0.8), 0, 1);
      return clamp(1.05 - box.top / window.innerHeight, 0.1, 0.9);
    };

    const show = (value: number) => {
      const frame = Math.round(value * (FRAMES - 1));
      if (frame === shown) return;
      shown = frame;
      const x = (frame % COLUMNS) / COLUMNS;
      const y = Math.floor(frame / COLUMNS) / (FRAMES / COLUMNS);
      sheet.style.transform = `translate3d(${-x * 100}%, ${-y * 100}%, 0)`;
      element.style.setProperty("--turn", value.toFixed(3));
    };

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      show(name === "robot" ? 0.75 : 0.9);
      return;
    }

    const step = (now: number) => {
      const goal = target();
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 1 / 60;
      const next = goal + (current - goal) * Math.exp(-FOLLOW_RATE * dt);
      const arrived = Math.abs(next - goal) < 0.004;
      current = arrived ? goal : next;
      last = arrived ? 0 : now;
      show(current);
      request = arrived || !visible ? 0 : window.requestAnimationFrame(step);
    };
    const follow = () => {
      if (visible && request === 0) request = window.requestAnimationFrame(step);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      pointerX = event.clientX;
      follow();
    };

    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      element.toggleAttribute("data-paused", !visible);
      follow();
    });
    visibility.observe(element);
    show(current);

    window.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("resize", follow, { passive: true });
    if (name === "robot") window.addEventListener("pointermove", onPointer, { passive: true });

    return () => {
      visibility.disconnect();
      window.removeEventListener("scroll", follow);
      window.removeEventListener("resize", follow);
      window.removeEventListener("pointermove", onPointer);
      if (request !== 0) window.cancelAnimationFrame(request);
    };
  }, [name]);

  return (
    <div ref={ref} className={cx(styles.object, className)} data-name={name} data-paused="" aria-hidden="true">
      <div className={styles.shadow} />
      <div className={styles.floater}>
        <div className={styles.window}>
          <div ref={sheetRef} className={styles.sheet} />
        </div>
        <div className={styles.light} />
      </div>
    </div>
  );
}
