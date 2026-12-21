"use client";

import { Fragment, useEffect, useRef } from "react";
import { cx } from "@/lib/cx";
import styles from "./HeroTitle.module.css";

const SWEEP_START_MS = 1200;
const SWEEP_EVERY_MS = 6500;
/** Long enough for the last word. */
const SWEEP_MS = 2200;

/**
 * Splits the heading into words so each can arrive, and be lit, on its own
 * beat. Words from `accentFrom` on keep the brand colour. Keep the heading to
 * ten words: the stagger is written as nth-child rules, not inline delays.
 */
export function HeroTitle({
  text,
  accentFrom,
  accentClassName,
  mobileBreakAfter,
  className,
}: {
  text: string;
  /** Index of the first word that should be highlighted. */
  accentFrom: number;
  accentClassName?: string;
  mobileBreakAfter?: number;
  className?: string;
}) {
  const words = text.split(" ");
  const ref = useRef<HTMLHeadingElement>(null);

  // The gradient repaints the text on every frame, so it is only on while the
  // light crosses and never off screen.
  useEffect(() => {
    const title = ref.current;
    if (!title || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let visible = true;
    let timer = 0;
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
    });
    observer.observe(title);

    const rest = () => {
      title.removeAttribute("data-sweep");
      timer = window.setTimeout(sweep, SWEEP_EVERY_MS - SWEEP_MS);
    };
    const sweep = () => {
      if (visible) title.setAttribute("data-sweep", "");
      timer = window.setTimeout(rest, SWEEP_MS);
    };
    timer = window.setTimeout(sweep, SWEEP_START_MS);

    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  return (
    <h1 ref={ref} className={cx(styles.title, className)}>
      {words.map((word, index) => (
        <Fragment key={`${word}-${index}`}>
          <span
            data-word-index={index}
            className={cx(
              styles.word,
              index >= accentFrom && styles.accent,
              index >= accentFrom && accentClassName && styles.goldAccent,
              index >= accentFrom && accentClassName,
            )}
          >
            {word}
          </span>
          {index === mobileBreakAfter ? <br className={styles.mobileBreak} /> : null}
          {index < words.length - 1 ? " " : null}
        </Fragment>
      ))}
    </h1>
  );
}
