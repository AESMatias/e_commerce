import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/scheduling", () => ({ getBusinessTimezone: async () => "America/Santiago" }));

const rows: Record<string, unknown> = {
  bookings: {
    id: "b1",
    starts_at: "2027-01-05T15:00:00.000Z",
    ends_at: "2027-01-05T15:30:00.000Z",
    deposit_cents: 3000,
    currency: "usd",
    project_notes: "<img src=x> a shop",
    customer_id: "c1",
    package_id: "p1",
  },
  customers: { email: "client@example.com", full_name: "Ana <b>Test</b>", company: null },
  service_packages: { slug: "x", name: "Starter", service_id: "s1" },
  services: { slug: "x", name: "Automation Bots" },
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: rows[table] }) };
      return query;
    },
  }),
}));

import { siteConfig } from "@/config/site";
import { sendBookingConfirmedEmails } from "@/lib/booking/notifications";

describe("Booking emails", () => {
  const send = vi.fn();

  beforeEach(() => {
    send.mockReset().mockImplementation(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", send);
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("OWNER_EMAIL", "owner@example.com");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const emails = () => send.mock.calls.map((call) => JSON.parse(call[1].body as string));
  const emailTo = (address: string) => emails().find((email) => email.to[0] === address);

  it("tells the owner who paid and when the call is", async () => {
    await sendBookingConfirmedEmails("b1", "es");
    const email = emailTo("owner@example.com");
    expect(email.reply_to).toBe("client@example.com");
    expect(email.subject).toContain("$30");
    expect(email.subject).toContain("5 de enero");
  });

  it("confirms the time to the client and says how to change it", async () => {
    await sendBookingConfirmedEmails("b1", "es");
    const email = emailTo("client@example.com");
    expect(email.reply_to).toBe("owner@example.com");
    expect(email.subject).toContain("Tu llamada está agendada");
    expect(email.html).toContain("cambiar o cancelar");
    expect(email.html).toContain(siteConfig.contactEmail);
  });

  it("writes to the client in their language", async () => {
    await sendBookingConfirmedEmails("b1", "en");
    expect(emailTo("client@example.com").subject).toContain("Your call is booked");
  });

  it("falls back to the contact email", async () => {
    vi.stubEnv("OWNER_EMAIL", "");
    await sendBookingConfirmedEmails("b1", "es");
    expect(emailTo(siteConfig.contactEmail)).toBeDefined();
  });

  it("escapes what the client wrote", async () => {
    await sendBookingConfirmedEmails("b1", "es");
    for (const email of emails()) {
      expect(email.html).not.toContain("<img");
      expect(email.html).toContain("Ana &lt;b&gt;Test&lt;/b&gt;");
    }
  });

  it("logs an error when Resend is not configured", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await sendBookingConfirmedEmails("b1", "es");
    expect(send).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
  });
});
