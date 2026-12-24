import { describe, expect, it } from "vitest";
import {
  checkLength,
  costMicros,
  countWords,
  dailyBudgetMicros,
  DEFAULT_MODEL,
  MONTHLY_BUDGET_MICROS,
  PROXY_LIMIT,
  VISITOR_LIMIT,
  worstCaseMicros,
} from "@/lib/advisor/limits";
import { identifyVisitor } from "@/lib/advisor/visitor";

const DEVICE = "a".repeat(64);
const NOW = new Date("2026-12-23T15:00:00Z");

function ask(headers: Record<string, string>, ip = "200.14.80.7", now = NOW) {
  return identifyVisitor(new Request("https://example.test/api/advisor", { headers }), ip, "secret", now);
}

describe("advisor budget", () => {
  it("never adds up to more than the month allows", () => {
    for (let month = 0; month < 12; month++) {
      const days = new Date(Date.UTC(2027, month + 1, 0)).getUTCDate();
      expect(dailyBudgetMicros(new Date(Date.UTC(2027, month, 5))) * days).toBeLessThanOrEqual(MONTHLY_BUDGET_MICROS);
    }
  });

  it("charges an unknown model as the most expensive one", () => {
    expect(costMicros("gemini-next", 1000, 1000)).toBeGreaterThan(costMicros("gemini-helium", 1000, 1000));
  });

  it("reserves more than a long question really costs, and several fit in a day", () => {
    const reserved = worstCaseMicros(DEFAULT_MODEL, 9000);
    expect(reserved).toBeGreaterThan(costMicros(DEFAULT_MODEL, 3000, 850));
    expect(reserved * 10).toBeLessThan(dailyBudgetMicros(NOW));
  });
});

describe("message length", () => {
  it("asks for some context first and accepts short answers later", () => {
    expect(checkLength("quiero una web", true)).toBe("short");
    expect(checkLength("quiero una web nueva", true)).toBeNull();
    expect(checkLength("sí", false)).toBeNull();
    expect(checkLength("  ...  ", false)).toBe("short");
  });

  it("stops long messages by words and by characters", () => {
    expect(checkLength("palabra ".repeat(80), true)).not.toBe("short");
    expect(checkLength("uno ".repeat(81), true)).toBe("long");
    expect(checkLength(`a b c ${"x".repeat(500)}`, true)).toBe("long");
    expect(countWords("¿Cuánto cuesta — una tienda?")).toBe(4);
  });
});

describe("visitor identity", () => {
  const headers = { "x-device": `${DEVICE}.-180`, "x-vercel-ip-timezone": "America/Santiago" };

  it("recognises the machine behind another IP and without cookies", () => {
    const [first, second] = [ask(headers), ask(headers, "45.12.9.1")];
    expect(second.keys[0]).not.toBe(first.keys[0]);
    expect(second.keys[2]).toBe(first.keys[2]);
  });

  it("allows less when the clock does not match the country of the IP", () => {
    expect(ask(headers).limits[0]).toBe(VISITOR_LIMIT);
    expect(ask({ ...headers, "x-vercel-ip-timezone": "Europe/Berlin" }).limits[0]).toBe(PROXY_LIMIT);
    expect(ask({}).limits[0]).toBe(PROXY_LIMIT);
  });

  it("counts a whole IPv6 block as one address", () => {
    expect(ask(headers, "2800:300:6a::1").keys[0]).toBe(ask(headers, "2800:0300:6a:0:ffff::9").keys[0]);
    expect(ask(headers, "2800:300:6a:1::1").keys[0]).not.toBe(ask(headers, "2800:300:6a::1").keys[0]);
    expect(ask(headers, "::ffff:200.14.80.7").keys[0]).toBe(ask(headers).keys[0]);
  });

  it("reuses the cookie and stores nothing readable", () => {
    const id = "0b9c2f2e-6f1a-4a55-9a51-0d9c1f3c7e10";
    const visitor = ask({ ...headers, cookie: `locale=es; advisor=${id}` });
    expect(visitor.newCookie).toBeNull();
    expect(visitor.keys.join()).not.toMatch(/200\.14|aaaa|0b9c2f2e/);
  });

  it("starts over the next day", () => {
    expect(ask(headers, undefined, new Date("2026-12-24T15:00:00Z")).keys[2]).not.toBe(ask(headers).keys[2]);
  });
});
