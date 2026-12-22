import { describe, it, expect, vi } from "vitest";
import { siteConfig } from "@/config/site";
import { dictionaries } from "@/i18n/dictionaries";

const { update, checkout } = vi.hoisted(() => ({
  update: vi.fn(() => ({ eq: async () => ({ error: null }) })),
  checkout: vi.fn(async (input: { booking: { deposit_cents: number } }) => {
    return `https://pay/${input.booking.deposit_cents}`;
  }),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000" }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));
vi.mock("@/i18n/server", () => ({ getDictionary: async () => ({ locale: "es", t: dictionaries.es }) }));
vi.mock("@/lib/catalog", () => ({
  getPackageBySlug: async () => ({ service: { name: "Bots" }, servicePackage: { name: "Inicial" } }),
}));
vi.mock("@/lib/payments/checkout", () => ({ isPaymentConfigured: () => true, createDepositCheckout: checkout }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: { id: "b1", deposit_cents: 7500, currency: "usd" }, error: null }),
    from: () => ({ update }),
  }),
}));

import { createBookingAction } from "@/lib/booking/actions";

describe("Booking fee", () => {
  it.each(["scheduled", "unscheduled"])("charges the fee, not the package deposit (%s)", async (mode) => {
    const form = new FormData();
    form.set("packageSlug", "automation-bots-growth");
    form.set("mode", mode);
    form.set("startsAt", mode === "scheduled" ? "2027-01-05T14:00:00Z" : "");
    form.set("fullName", "Ana Gomez");
    form.set("email", "ana@example.com");

    await expect(createBookingAction({ status: "idle" }, form)).rejects.toThrow("redirect https://pay/200");
    expect(siteConfig.bookingFeeCents).toBe(200);
    expect(update).toHaveBeenLastCalledWith({ deposit_cents: 200 });
  });
});
