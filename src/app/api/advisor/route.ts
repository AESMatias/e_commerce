import { google } from "@ai-sdk/google";
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  streamText,
  tool,
  type ModelMessage,
} from "ai";
import { after } from "next/server";
import { z } from "zod";
import { interpolate } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import {
  checkLength,
  costMicros,
  DEFAULT_MODEL,
  DEFAULT_THINKING,
  MAX_CONVERSATION_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGES,
  MAX_OUTPUT_TOKENS,
  MAX_WORDS,
  MIN_WORDS_FIRST,
} from "@/lib/advisor/limits";
import { buildAdvisorSystemPrompt } from "@/lib/advisor/prompt";
import { buildCachedRecommendation, findMatchingScenario } from "@/lib/advisor/scenarios";
import { saveRecommendation } from "@/lib/advisor/recommendations";
import { identifyVisitor, VISITOR_COOKIE } from "@/lib/advisor/visitor";
import { getCatalog } from "@/lib/catalog";
import { serverEnv } from "@/lib/env";
import { formatPrice } from "@/lib/format";
import { checkAdvisorBurst, getClientIp, reserveQuestion } from "@/lib/rate-limit";
import type { PackageRecommendation } from "@/types/advisor";
import type { Service } from "@/types/catalog";

export const maxDuration = 30;

const MODEL = process.env.GOOGLE_ADVISOR_MODEL?.trim() || DEFAULT_MODEL;
const THINKING = process.env.GOOGLE_ADVISOR_THINKING?.trim() || DEFAULT_THINKING;

const requestSchema = z.object({
  messages: z
    .array(
      z.looseObject({
        role: z.enum(["user", "assistant"]),
        parts: z.array(z.looseObject({ type: z.string() })),
      }),
    )
    .min(1)
    .max(MAX_MESSAGES),
});

/** Rough size of the tool definition sent with every question */
const TOOL_CHARS = 1200;

type Turn = { role: "user" | "assistant"; content: string };

/** Only the words. The history comes from the browser, so tool results in it prove nothing. */
function toTurns(messages: z.infer<typeof requestSchema>["messages"]): Turn[] {
  return messages
    .map(({ role, parts }) => ({
      role,
      content: parts
        .map((part) => {
          if (part.type === "text" && typeof part.text === "string") return part.text;
          const slug = (part.input as { packageSlug?: unknown } | undefined)?.packageSlug;
          return part.type === "tool-recommendPackage" && typeof slug === "string" ? `(Recommended: ${slug})` : "";
        })
        .filter(Boolean)
        .join("\n"),
    }))
    .filter((turn) => turn.content);
}

function plainTextResponse(body: string, status: number, headers?: HeadersInit): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });
}

export async function POST(request: Request) {
  // The chat runs on the same site, so the language cookie comes along.
  const { locale, t } = await getDictionary();
  const errors = t.advisor.errors;

  const ip = getClientIp(request);
  const burst = checkAdvisorBurst(ip);
  if (!burst.ok) {
    return plainTextResponse(errors.tooFast, 429, { "retry-after": String(burst.retryAfterSeconds) });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return plainTextResponse(errors.invalidBody, 400);
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return plainTextResponse(errors.invalidBody, 400);
  }

  const turns = toTurns(parsed.data.messages);
  const last = turns.at(-1);
  if (!last || last.role !== "user") return plainTextResponse(errors.invalidBody, 400);

  const isFirst = turns.length === 1;
  const problem = checkLength(last.content, isFirst);
  if (problem === "short") {
    return plainTextResponse(interpolate(errors.messageTooShort, { min: MIN_WORDS_FIRST }), 422);
  }
  if (problem === "long") {
    return plainTextResponse(interpolate(errors.messageTooLong, { words: MAX_WORDS, max: MAX_MESSAGE_CHARS }), 413);
  }

  const conversationChars = turns.reduce((sum, turn) => sum + turn.content.length, 0);
  if (conversationChars > MAX_CONVERSATION_CHARS) {
    return plainTextResponse(errors.conversationTooLong, 413);
  }

  // Saved answers cost nothing, so they do not count as questions
  const cachedScenario = isFirst ? findMatchingScenario(last.content) : null;
  if (cachedScenario) {
    let catalog: Service[] = [];
    try {
      catalog = await getCatalog(locale);
    } catch {
      catalog = [];
    }

    const localized = cachedScenario.response[locale] ?? cachedScenario.response.en;
    const recommendation = buildCachedRecommendation(cachedScenario, locale, catalog);

    const stream = createUIMessageStream({
      execute({ writer }) {
        writer.write({ type: "text-start", id: "cached-text" });
        writer.write({ type: "text-delta", id: "cached-text", delta: localized.text });
        writer.write({ type: "text-end", id: "cached-text" });
        writer.write({
          type: "tool-input-available",
          toolCallId: `call_${cachedScenario.id}`,
          toolName: "recommendPackage",
          input: {
            packageSlug: cachedScenario.packageSlug,
            problemSummary: localized.problemSummary,
            reasoning: localized.reasoning,
          },
        });
        writer.write({
          type: "tool-output-available",
          toolCallId: `call_${cachedScenario.id}`,
          output: recommendation,
        });
      },
    });

    return createUIMessageStreamResponse({ stream });
  }

  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return plainTextResponse(errors.notConfigured, 503);
  }

  const catalog = await getCatalog(locale);
  const packageSlugs = catalog.flatMap((service) => service.packages.map((pkg) => pkg.slug));
  if (packageSlugs.length === 0) {
    return plainTextResponse(errors.catalogUnavailable, 503);
  }

  const recommendPackage = tool({
    description:
      "Recommend exactly one package from the catalog once you understand the visitor's problem. The interface renders the package details as a card.",
    inputSchema: z.object({
      packageSlug: z.enum(packageSlugs as [string, ...string[]]).describe("Slug of the recommended package"),
      problemSummary: z.string().max(500).describe("One sentence describing the visitor's business problem"),
      reasoning: z.string().max(600).describe("Why this package fits, addressed to the visitor"),
    }),
    execute: async ({ packageSlug, problemSummary, reasoning }): Promise<PackageRecommendation> => {
      const service = catalog.find((item) => item.packages.some((pkg) => pkg.slug === packageSlug));
      const servicePackage = service?.packages.find((pkg) => pkg.slug === packageSlug);

      if (!service || !servicePackage) {
        throw new Error(`Unknown package: ${packageSlug}`);
      }

      const recommendationId = await saveRecommendation({
        packageSlug,
        problemSummary,
        reasoning,
        model: MODEL,
      });

      return {
        recommendationId,
        packageSlug,
        serviceName: service.name,
        packageName: servicePackage.name,
        summary: servicePackage.summary,
        price: formatPrice(servicePackage.priceCents, servicePackage.currency, locale),
        deposit: formatPrice(servicePackage.depositCents, servicePackage.currency, locale),
        timeline: servicePackage.timeline,
        deliverables: servicePackage.deliverables,
        reasoning,
        bookingHref: `/book/${servicePackage.slug}`,
      };
    },
  });

  const system = buildAdvisorSystemPrompt(catalog, locale);
  const visitor = identifyVisitor(request, ip, serverEnv.supabaseSecretKey);
  const reservation = await reserveQuestion(visitor, MODEL, system.length + TOOL_CHARS + conversationChars);
  if (!reservation.ok) {
    const message = reservation.scope === "visitor" ? errors.tooManyFromVisitor : errors.budgetUsedUp;
    return plainTextResponse(message, 429, { "retry-after": String(reservation.retryAfterSeconds) });
  }

  let spent = 0;
  let failed = false;

  const result = streamText({
    model: google(MODEL),
    system,
    messages: turns satisfies ModelMessage[],
    tools: { recommendPackage },
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    maxRetries: 1,
    providerOptions: { google: { thinkingConfig: { thinkingLevel: THINKING } } },
    onStepFinish: ({ usage }) => {
      const input = usage.inputTokens ?? 0;
      // The total includes thinking, which is billed as output
      spent += costMicros(MODEL, input, Math.max((usage.totalTokens ?? 0) - input, usage.outputTokens ?? 0));
    },
    onError: ({ error }) => {
      failed = true;
      console.error("[advisor] model call failed", { model: MODEL, error });
    },
  });

  // Runs to the end even if the visitor leaves, so the cost is always recorded
  after(async () => {
    await result.consumeStream();
    if (spent > 0 || failed) await reservation.settle(spent);
  });

  const headers = new Headers();
  if (visitor.newCookie) {
    headers.set(
      "set-cookie",
      `${VISITOR_COOKIE}=${visitor.newCookie}; Path=/api/advisor; Max-Age=86400; HttpOnly; Secure; SameSite=Strict`,
    );
  }

  return result.toUIMessageStreamResponse({ headers, onError: () => errors.modelFailed });
}
