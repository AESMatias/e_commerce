/** Everything that decides what the advisor may cost. Shared with the browser. */

export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_THINKING = "low";

export const MONTHLY_BUDGET_USD = 1.5;

/** Questions per visitor and day */
export const VISITOR_LIMIT = 12;
/** Same, for a browser whose clock does not match the country of its IP (VPN, proxy) */
export const PROXY_LIMIT = 4;
/** Shared by a whole network: offices, campuses, mobile carriers */
export const NETWORK_LIMIT = 24;

export const MIN_WORDS_FIRST = 4;
export const MAX_WORDS = 80;
export const MAX_MESSAGE_CHARS = 500;
export const MAX_CONVERSATION_CHARS = 3000;
export const MAX_MESSAGES = 10;

/** Thinking included */
export const MAX_OUTPUT_TOKENS = 900;

/** USD per million tokens, which is also micro-dollars per token */
const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3.6-flash": { input: 1.5, output: 7.5 },
  "gemini-3.8-flash": { input: 1.5, output: 7.5 },
  "gemini-helium": { input: 1.5, output: 7.5 },
};
/** A model that is not listed is billed as the most expensive one here */
const UNKNOWN_PRICE = { input: 4, output: 20 };

/** Low on purpose, so a reservation never falls short */
const CHARS_PER_TOKEN = 2.5;

export function costMicros(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES[model] ?? UNKNOWN_PRICE;
  return Math.ceil(inputTokens * price.input + outputTokens * price.output);
}

/** The most a question can cost, reserved before asking the model. */
export function worstCaseMicros(model: string, inputChars: number): number {
  return costMicros(model, Math.ceil(inputChars / CHARS_PER_TOKEN), MAX_OUTPUT_TOKENS);
}

export const MONTHLY_BUDGET_MICROS = MONTHLY_BUDGET_USD * 1_000_000;

/** An even share per day, so the month cannot run over. */
export function dailyBudgetMicros(date: Date): number {
  const days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  return Math.floor(MONTHLY_BUDGET_MICROS / days);
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

export type LengthProblem = "short" | "long" | null;

/** A first message needs some context; later ones can be a plain "yes". */
export function checkLength(text: string, isFirst: boolean): LengthProblem {
  const words = countWords(text);
  if (words < (isFirst ? MIN_WORDS_FIRST : 1)) return "short";
  return words > MAX_WORDS || text.length > MAX_MESSAGE_CHARS ? "long" : null;
}
