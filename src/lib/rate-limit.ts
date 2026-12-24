import "server-only";
import {
  dailyBudgetMicros,
  MONTHLY_BUDGET_MICROS,
  PROXY_LIMIT,
  VISITOR_LIMIT,
  worstCaseMicros,
} from "@/lib/advisor/limits";
import type { Visitor } from "@/lib/advisor/visitor";
import { createAdminClient } from "@/lib/supabase/admin";

const MINUTE = 60_000;

/** Requests of any kind, saved answers included */
const BURST_LIMIT = { limit: 30, windowMs: 5 * MINUTE };
const LOGIN_LIMIT = { limit: 8, windowMs: 10 * MINUTE };

const MAX_TRACKED_IPS = 5000;

type Counter = { count: number; resetAt: number };

const counters = new Map<string, Counter>();

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/** In memory, so each server instance counts on its own. Only a first filter. */
function hit(key: string, { limit, windowMs }: { limit: number; windowMs: number }): RateLimitResult {
  const now = Date.now();

  if (counters.size > MAX_TRACKED_IPS) {
    for (const [name, counter] of counters) {
      if (counter.resetAt <= now) counters.delete(name);
    }
  }

  const current = counters.get(key);
  const counter = current && current.resetAt > now ? current : { count: 0, resetAt: now + windowMs };
  if (counter.count >= limit) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((counter.resetAt - now) / 1000)) };
  }

  counters.set(key, { count: counter.count + 1, resetAt: counter.resetAt });
  return { ok: true };
}

export function checkAdvisorBurst(ip: string): RateLimitResult {
  return hit(`advisor:${ip}`, BURST_LIMIT);
}

export type Reservation =
  | { ok: true; settle: (costMicros: number) => Promise<void> }
  | { ok: false; scope: "visitor" | "budget"; retryAfterSeconds: number };

/**
 * Takes the worst-case cost of a question out of the budget before asking the
 * model; settle() replaces it with the real one. If the counters cannot be
 * read the question is refused: no count, no spending.
 */
export async function reserveQuestion(visitor: Visitor, model: string, inputChars: number): Promise<Reservation> {
  const reserved = worstCaseMicros(model, inputChars);
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("reserve_advisor_question", {
    p_keys: visitor.keys,
    p_limits: visitor.limits,
    p_cost: reserved,
    p_daily_budget: dailyBudgetMicros(new Date()),
    p_month_budget: MONTHLY_BUDGET_MICROS,
  });

  if (error || !data) {
    console.error("[rate-limit] could not reserve the question", error);
    return { ok: false, scope: "budget", retryAfterSeconds: 60 };
  }

  if (data.scope !== null) {
    return { ok: false, scope: data.scope === "visitor" ? "visitor" : "budget", retryAfterSeconds: data.retry };
  }

  return {
    ok: true,
    async settle(costMicros) {
      const { error: settleError } = await supabase.rpc("settle_advisor_question", {
        p_day: data.day,
        p_month: data.month,
        p_reserved: reserved,
        p_cost: costMicros,
      });
      // The reservation stays: the count errs on the expensive side
      if (settleError) console.error("[rate-limit] could not settle the question", settleError);
    },
  };
}

export type BudgetUsage = { usedUsd: number; limitUsd: number; resetsAt: Date };

export type AdvisorUsage = {
  today: BudgetUsage;
  month: BudgetUsage;
  perVisitor: { limit: number; proxyLimit: number };
};

/** What the advisor has spent, for the admin panel. */
export async function getAdvisorUsage(): Promise<AdvisorUsage> {
  const now = new Date();
  const day = `cost:${now.toISOString().slice(0, 10)}`;
  const month = `cost:${now.toISOString().slice(0, 7)}`;

  const { data, error } = await createAdminClient()
    .from("advisor_usage")
    .select("bucket, used")
    .in("bucket", [day, month]);

  if (error) throw new Error(`Could not load advisor usage: ${error.message}`);

  const usd = (key: string) => (data.find((row) => row.bucket === key)?.used ?? 0) / 1_000_000;

  return {
    today: {
      usedUsd: usd(day),
      limitUsd: dailyBudgetMicros(now) / 1_000_000,
      resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)),
    },
    month: {
      usedUsd: usd(month),
      limitUsd: MONTHLY_BUDGET_MICROS / 1_000_000,
      resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
    },
    perVisitor: { limit: VISITOR_LIMIT, proxyLimit: PROXY_LIMIT },
  };
}

/** Throttles admin login attempts so the password cannot be brute forced. */
export function checkLoginRateLimit(ip: string): RateLimitResult {
  return hit(`login:${ip}`, LOGIN_LIMIT);
}

/** Vercel overwrites these headers, so a visitor cannot fake them there. */
export function getClientIp(request: Request): string {
  const forwardedFor =
    request.headers.get("x-vercel-forwarded-for") ?? request.headers.get("x-forwarded-for");
  const first = forwardedFor?.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || "unknown";
}
