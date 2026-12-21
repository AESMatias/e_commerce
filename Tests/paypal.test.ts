import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/booking/notifications", () => ({
  sendBookingConfirmedEmails: vi.fn(async () => undefined),
  sendSlotConflictEmail: vi.fn(async () => undefined),
}));

type Row = Record<string, unknown>;
const db: { bookings: Row[]; payments: Row[] } = { bookings: [], payments: [] };
const rpc = vi.fn();

/** Just enough of the Supabase client for these queries. */
function from(table: "bookings" | "payments") {
  const filters: ((row: Row) => boolean)[] = [];
  let changes: Row | undefined;
  const run = () => {
    const rows = db[table].filter((row) => filters.every((matches) => matches(row)));
    if (changes) rows.forEach((row) => Object.assign(row, changes));
    return rows;
  };
  const query = {
    select: () => query,
    update: (values: Row) => ((changes = values), query),
    insert: async (row: Row) => (db[table].push({ status: "pending", ...row }), { error: null }),
    eq: (key: string, value: unknown) => (filters.push((row) => row[key] === value), query),
    gt: (key: string, value: string) => (filters.push((row) => String(row[key]) > value), query),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (result: unknown) => void) => resolve({ data: run(), error: null }),
  };
  return query;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from, rpc }) }));

import { POST as handleWebhook } from "@/app/api/paypal/webhook/route";
import { sendBookingConfirmedEmails, sendSlotConflictEmail } from "@/lib/booking/notifications";
import { getPaymentProvider, isTestPayment } from "@/lib/payments/checkout";
import { createPayPalCheckout } from "@/lib/paypal/checkout";
import { settlePayPalPayment } from "@/lib/paypal/settle";

const BOOKING_ID = "11111111-2222-3333-4444-555555555555";
const ORDER_ID = "ORDER1";
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

const paypal = {
  status: "APPROVED",
  charge: null as null | { id: string; status: string; amount: { value: string; currency_code: string } },
  captureStatus: "COMPLETED",
  captureError: "",
  amount: "30.00",
  signature: "SUCCESS",
  captures: 0,
  requests: [] as { url: string; headers: Record<string, string>; body: string }[],
};

const order = () => ({
  id: ORDER_ID,
  status: paypal.status,
  links: [{ rel: "payer-action", href: "https://www.paypal.com/checkoutnow?token=ORDER1" }],
  purchase_units: [
    { custom_id: `${BOOKING_ID}:es`, ...(paypal.charge ? { payments: { captures: [paypal.charge] } } : {}) },
  ],
});

const fakeFetch = vi.fn(async (url: string, init: RequestInit) => {
  const headers = init.headers as Record<string, string>;
  paypal.requests.push({ url, headers, body: String(init.body ?? "") });
  if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "token", expires_in: 3600 });
  if (url.endsWith("/verify-webhook-signature")) return Response.json({ verification_status: paypal.signature });
  if (url.endsWith("/capture")) {
    if (paypal.captureError === "NETWORK") throw new TypeError("fetch failed");
    if (paypal.captureError) {
      return Response.json({ details: [{ issue: paypal.captureError }] }, { status: 422 });
    }
    paypal.captures += 1;
    paypal.status = "COMPLETED";
    paypal.charge = {
      id: "CAPTURE1",
      status: paypal.captureStatus,
      amount: { value: paypal.amount, currency_code: "USD" },
    };
    return Response.json({ id: ORDER_ID, status: "COMPLETED", purchase_units: [{ payments: { captures: [paypal.charge] } }] });
  }
  return Response.json(order());
});

beforeEach(() => {
  Object.assign(paypal, {
    status: "APPROVED",
    charge: null,
    captureStatus: "COMPLETED",
    captureError: "",
    amount: "30.00",
    signature: "SUCCESS",
    captures: 0,
    requests: [],
  });
  db.bookings = [{ id: BOOKING_ID, status: "pending_payment", expires_at: inMinutes(20) }];
  db.payments = [
    {
      booking_id: BOOKING_ID,
      stripe_checkout_session_id: ORDER_ID,
      amount_cents: 3000,
      currency: "usd",
      status: "pending",
    },
  ];
  // Same results as confirm_booking_payment in the migrations
  rpc.mockReset().mockImplementation(async () => {
    const payment = db.payments[0]!;
    if (payment.status === "paid") return { data: "already_paid", error: null };
    payment.status = "paid";
    db.bookings[0]!.status = "confirmed";
    return { data: "confirmed", error: null };
  });
  vi.mocked(sendBookingConfirmedEmails).mockClear();
  vi.mocked(sendSlotConflictEmail).mockClear();
  vi.stubGlobal("fetch", fakeFetch);
  vi.stubEnv("PAYMENT_PROVIDER", "");
  vi.stubEnv("PAYPAL_ENV", "");
  vi.stubEnv("PAYPAL_CLIENT_ID", "id");
  vi.stubEnv("PAYPAL_CLIENT_SECRET", "secret");
  vi.stubEnv("PAYPAL_WEBHOOK_ID", "WH1");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Payment provider", () => {
  it("is PayPal unless Stripe is asked for", () => {
    expect(getPaymentProvider()).toBe("paypal");
    vi.stubEnv("PAYMENT_PROVIDER", "stripe");
    expect(getPaymentProvider()).toBe("stripe");
  });

  it("only charges for real when PAYPAL_ENV is live", () => {
    expect(isTestPayment()).toBe(true);
    vi.stubEnv("PAYPAL_ENV", "prod");
    expect(isTestPayment()).toBe(true);
    vi.stubEnv("PAYPAL_ENV", "live");
    expect(isTestPayment()).toBe(false);
  });
});

describe("PayPal order", () => {
  it("asks for the deposit stored in the booking", async () => {
    db.payments = [];
    const url = await createPayPalCheckout({
      booking: { id: BOOKING_ID, deposit_cents: 12550, currency: "usd" } as never,
      customerEmail: "client@example.com",
      productName: "Bots",
      productDescription: "",
      locale: "es",
      origin: "https://example.com",
    });

    expect(url).toContain("paypal.com/checkoutnow");
    const body = JSON.parse(paypal.requests.at(-1)!.body);
    expect(body.purchase_units[0].amount).toEqual({ currency_code: "USD", value: "125.50" });
    expect(body.payment_source.paypal.experience_context.return_url).toBe(
      `https://example.com/booking/${BOOKING_ID}?paid=1`,
    );
    expect(db.payments[0]).toMatchObject({ stripe_checkout_session_id: ORDER_ID, amount_cents: 12550 });
  });
});

describe("Settling a PayPal payment", () => {
  it("charges once and confirms once, however many times it runs", async () => {
    expect(await settlePayPalPayment(ORDER_ID)).toBe("paid");
    expect(await settlePayPalPayment(ORDER_ID)).toBe("paid");
    expect(paypal.captures).toBe(1);
    expect(sendBookingConfirmedEmails).toHaveBeenCalledExactlyOnceWith(BOOKING_ID, "es");
  });

  it("extends a hold that is about to lapse but never shortens one", async () => {
    paypal.captureError = "INSTRUMENT_DECLINED";
    const long = inMinutes(34);
    db.bookings[0]!.expires_at = long;
    await settlePayPalPayment(ORDER_ID);
    expect(db.bookings[0]!.expires_at).toBe(long);

    db.bookings[0]!.expires_at = inMinutes(1);
    await settlePayPalPayment(ORDER_ID);
    expect(String(db.bookings[0]!.expires_at) > inMinutes(14)).toBe(true);
  });

  it("lets a declined client pay with another card", async () => {
    paypal.captureError = "INSTRUMENT_DECLINED";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("unpaid");
    paypal.captureError = "";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("paid");
    const captures = paypal.requests.filter((request) => request.url.endsWith("/capture"));
    expect(captures.every((request) => !request.headers["paypal-request-id"])).toBe(true);
  });

  it("does not charge when the hold has expired", async () => {
    db.bookings[0]!.expires_at = inMinutes(-1);
    expect(await settlePayPalPayment(ORDER_ID)).toBe("unpaid");
    expect(paypal.captures).toBe(0);
  });

  it("does not charge a cancelled booking", async () => {
    db.bookings[0]!.status = "cancelled";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("unpaid");
    expect(paypal.captures).toBe(0);
  });

  it("does nothing until the client approves", async () => {
    paypal.status = "PAYER_ACTION_REQUIRED";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("unpaid");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not confirm a declined card", async () => {
    paypal.captureError = "INSTRUMENT_DECLINED";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("unpaid");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("waits for a payment under review", async () => {
    paypal.captureStatus = "PENDING";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("processing");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not confirm a different amount", async () => {
    paypal.amount = "0.01";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("processing");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("recovers after a network failure during the charge", async () => {
    paypal.captureError = "NETWORK";
    await expect(settlePayPalPayment(ORDER_ID)).rejects.toThrow();
    paypal.captureError = "";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("paid");
  });

  it("confirms an order that was already charged", async () => {
    await settlePayPalPayment(ORDER_ID);
    db.payments[0]!.status = "pending";
    paypal.captureError = "ORDER_ALREADY_CAPTURED";
    expect(await settlePayPalPayment(ORDER_ID)).toBe("paid");
    expect(paypal.captures).toBe(1);
  });

  it("warns the owner when the time was taken", async () => {
    rpc.mockResolvedValue({ data: "slot_conflict", error: null });
    await settlePayPalPayment(ORDER_ID);
    expect(sendSlotConflictEmail).toHaveBeenCalledOnce();
    expect(sendBookingConfirmedEmails).not.toHaveBeenCalled();
  });

  it("never touches orders from another site", async () => {
    expect(await settlePayPalPayment("SOMEONE-ELSE")).toBe("unknown");
    expect(paypal.requests).toHaveLength(0);
  });
});

describe("PayPal webhook", () => {
  const signed = {
    "paypal-auth-algo": "SHA256withRSA",
    "paypal-cert-url": "https://api.paypal.com/cert",
    "paypal-transmission-id": "t1",
    "paypal-transmission-sig": "sig",
    "paypal-transmission-time": "now",
  };
  const send = (event: unknown, headers: Record<string, string> = signed) =>
    handleWebhook(
      new Request("http://localhost/api/paypal/webhook", { method: "POST", headers, body: JSON.stringify(event) }),
    );
  const approved = { event_type: "CHECKOUT.ORDER.APPROVED", resource: { id: ORDER_ID } };

  it("charges an approved order when the client never came back", async () => {
    const response = await send(approved);
    expect(await response.json()).toEqual({ received: true, result: "paid" });
    expect(paypal.captures).toBe(1);
  });

  it("rejects a forged event", async () => {
    paypal.signature = "FAILURE";
    expect((await send(approved)).status).toBe(400);
    expect(paypal.captures).toBe(0);
  });

  it("rejects an unsigned event", async () => {
    expect((await send(approved, {})).status).toBe(400);
    expect(paypal.captures).toBe(0);
  });

  it("asks PayPal to retry when something fails", async () => {
    paypal.captureError = "NETWORK";
    expect((await send(approved)).status).toBe(500);
  });

  it("returns 503 without a webhook id", async () => {
    vi.stubEnv("PAYPAL_WEBHOOK_ID", "");
    expect((await send(approved)).status).toBe(503);
  });
});
