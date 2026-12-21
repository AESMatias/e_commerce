"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@/lib/cx";
import type { EarthScene } from "./earth/scene";
import styles from "./EarthHero.module.css";

/** "flat" is the CSS planet, for devices without WebGL. */
type Mode = "loading" | "live" | "flat";

/**
 * The hero with the Earth: day side on the light theme, night side with the
 * city lights on the dark one. The drawing is in ./earth/scene, this only
 * sends it the scroll, the theme and the pointer.
 */
export function EarthHero({ children, className }: { children: ReactNode; className?: string }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>("loading");

  useEffect(() => {
    const stage = stageRef.current;
    const holder = holderRef.current;
    const content = contentRef.current;
    if (!stage || !holder || !content) return;

    const root = document.documentElement;
    const isDark = () => root.dataset.theme === "dark";
    let scene: EarthScene | null = null;
    let cancelled = false;

    // A canvas keeps its context for life, so each run needs a new one.
    const canvas = document.createElement("canvas");
    holder.append(canvas);

    const fallBack = () => {
      scene?.dispose();
      scene = null;
      setMode("flat");
    };

    const publishScroll = () => scene?.setScroll(Math.min(window.scrollY / Math.max(stage.offsetHeight, 1), 1));

    import("./earth/scene")
      .then(({ createEarthScene }) => {
        if (cancelled) return;
        scene = createEarthScene(stage, canvas, {
          dark: isDark(),
          still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          contentBottom: () => {
            const box = content.getBoundingClientRect();
            return box.bottom - stage.getBoundingClientRect().top - parseFloat(getComputedStyle(content).paddingBottom);
          },
          onReady: () => setMode("live"),
          onLost: fallBack,
        });
        if (scene) publishScroll();
        else fallBack();
      })
      .catch(fallBack);

    const theme = new MutationObserver(() => scene?.setDark(isDark()));
    theme.observe(root, { attributes: true, attributeFilter: ["data-theme"] });

    let heldAt: number | null = null;
    const onPointerMove = (event: PointerEvent) => {
      if (heldAt !== null) {
        scene?.drag(event.clientX - heldAt);
        heldAt = event.clientX;
      } else if (event.pointerType === "mouse") {
        const box = stage.getBoundingClientRect();
        scene?.setPointer(
          ((event.clientX - box.left) / box.width) * 2 - 1,
          ((event.clientY - box.top) / box.height) * 2 - 1,
        );
      }
    };
    // Drag to spin. Vertical swipes still scroll (touch-action).
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      heldAt = event.clientX;
      canvas.setPointerCapture(event.pointerId);
      scene?.drag(0);
    };
    const onPointerEnd = () => {
      heldAt = null;
      scene?.release();
    };

    window.addEventListener("scroll", publishScroll, { passive: true });
    stage.addEventListener("pointermove", onPointerMove, { passive: true });
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerup", onPointerEnd);
    canvas.addEventListener("pointercancel", onPointerEnd);

    return () => {
      cancelled = true;
      theme.disconnect();
      window.removeEventListener("scroll", publishScroll);
      stage.removeEventListener("pointermove", onPointerMove);
      scene?.dispose();
      canvas.remove();
    };
  }, []);

  return (
    <div ref={stageRef} className={cx(styles.stage, className)} data-mode={mode}>
      <div className={styles.stars} aria-hidden="true" />
      {mode === "flat" ? (
        <div className={styles.globe} aria-hidden="true">
          <div className={styles.day} />
          <div className={styles.shade} />
        </div>
      ) : null}
      <div ref={holderRef} className={styles.scene} aria-hidden="true" />
      <div className={styles.bloomCore} aria-hidden="true" />
      <div className={styles.bloomRing} aria-hidden="true" />
      <div className={styles.dawn} aria-hidden="true" />
      <div ref={contentRef} className={styles.content}>
        {children}
      </div>
    </div>
  );
}
