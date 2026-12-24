"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import {
  useEffect,
  useRef,
  useState,
  type AnimationEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Button } from "@/components/ui/Button";
import { interpolate } from "@/i18n/config";
import { useI18n } from "@/i18n/I18nProvider";
import { deviceHeader } from "@/lib/advisor/device";
import { checkLength, countWords, MAX_MESSAGE_CHARS, MAX_WORDS, MIN_WORDS_FIRST } from "@/lib/advisor/limits";
import { cx } from "@/lib/cx";
import { isPackageRecommendation } from "@/types/advisor";
import { PackageRecommendationCard } from "./PackageRecommendationCard";
import styles from "./AdvisorChat.module.css";

export function AdvisorChat() {
  const { t } = useI18n();
  const { messages, sendMessage, status, error } = useChat({
    transport: new DefaultChatTransport({
      api: "/api/advisor",
      headers: async () => ({ "x-device": await deviceHeader() }),
    }),
  });
  const [input, setInput] = useState("");
  // Keeps the border light on until the pulse that is playing finishes, so an
  // answer arriving mid-beat does not cut it off.
  const [isFinishingPulse, setIsFinishingPulse] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const isBusy = status === "submitted" || status === "streaming";
  const isGlowing = isBusy || isFinishingPulse;
  const isFirst = messages.length === 0;
  const problem = checkLength(input, isFirst);

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, status]);

  function send(text: string) {
    const value = text.trim();
    if (isBusy || checkLength(value, isFirst)) return;
    setInput("");
    setIsFinishingPulse(true);
    void sendMessage({ text: value });
  }

  /**
   * Fires at the end of every pulse (the animation lives on a pseudo-element,
   * whose events surface here). While the answer is still coming it keeps the
   * light on; once it has arrived, the pulse that is playing runs to its end
   * and no new one starts.
   */
  function handleAnimationIteration(event: AnimationEvent<HTMLDivElement>) {
    if (!event.animationName.includes("think-swell")) return;

    setIsFinishingPulse(isBusy);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send(input);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send(input);
    }
  }

  return (
    <div
      className={styles.chat}
      data-busy={isGlowing ? "true" : undefined}
      onAnimationIteration={handleAnimationIteration}
    >
      <div className={styles.messages} ref={scrollRef} aria-live="polite" aria-label={t.advisor.conversation}>
        {messages.length === 0 && (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>{t.advisor.emptyTitle}</p>
            <p className={styles.emptyText}>{t.advisor.emptyText}</p>
            <div className={styles.suggestions}>
              {t.advisor.suggestions.map((suggestion) => (
                <Button
                  key={suggestion}
                  variant="secondary"
                  size="sm"
                  className={styles.suggestion}
                  onClick={() => send(suggestion)}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          </div>
        )}

        {messages.map((message) => (
          <div
            key={message.id}
            className={cx(styles.message, message.role === "user" ? styles.user : styles.assistant)}
          >
            {message.parts.map((part, index) => {
              const key = `${message.id}-${index}`;

              if (part.type === "text") {
                return (
                  <p key={key} className={styles.text}>
                    {part.text}
                  </p>
                );
              }

              if (
                part.type === "tool-recommendPackage" &&
                part.state === "output-available" &&
                isPackageRecommendation(part.output)
              ) {
                return <PackageRecommendationCard key={key} recommendation={part.output} />;
              }

              return null;
            })}
          </div>
        ))}

        {status === "submitted" && (
          <div className={cx(styles.message, styles.assistant)}>
            <span className={styles.typing} aria-label={t.advisor.typing}>
              <span className={styles.dot} />
              <span className={styles.dot} />
              <span className={styles.dot} />
            </span>
          </div>
        )}

        {error && <p className={styles.error}>{error.message}</p>}
      </div>

      <form className={styles.composer} onSubmit={handleSubmit}>
        <label className={styles.srOnly} htmlFor="advisor-input">
          {t.advisor.inputLabel}
        </label>
        <textarea
          id="advisor-input"
          className={styles.textarea}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t.advisor.placeholder}
          rows={2}
          maxLength={MAX_MESSAGE_CHARS}
          aria-describedby="advisor-hint"
          disabled={isBusy}
        />
        <Button
          type="submit"
          className={styles.send}
          disabled={isBusy || problem !== null}
        >
          {t.advisor.send}
        </Button>
        <p id="advisor-hint" className={styles.hint} data-over={problem === "long"}>
          {isFirst && problem === "short"
            ? interpolate(t.advisor.minWords, { min: MIN_WORDS_FIRST })
            : interpolate(t.advisor.wordCount, { count: countWords(input), max: MAX_WORDS })}
        </p>
      </form>
    </div>
  );
}
