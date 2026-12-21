import "server-only";
import { defaultLocale, isLocale } from "@/i18n/config";
import { sendBookingConfirmedEmails, sendSlotConflictEmail } from "@/lib/booking/notifications";
import type { SettleResult } from "@/lib/payments/checkout";
import { toPayPalAmount } from "@/lib/paypal/checkout";
import { captureOrder, getOrder, PayPalError, type PayPalOrder } from "@/lib/paypal/client";
import { createAdminClient } from "@/lib/supabase/admin";

/** Enough to finish the capture, even if PayPal is slow and we have to retry. */
const CAPTURE_WINDOW_MS = 15 * 60 * 1000;

/** The client has to go back to PayPal and pay another way. */
const DECLINED = new Set(["INSTRUMENT_DECLINED", "PAYER_ACTION_REQUIRED", "ORDER_NOT_APPROVED"]);

/**
 * Charges an approved order and confirms its booking. Called when the client
 * comes back from PayPal and also by the webhook, in any order and as many
 * times as needed: the money is captured once and the booking confirmed once.
 */
export async function settlePayPalPayment(orderId: string): Promise<SettleResult> {
  const supabase = createAdminClient();

  const { data: payment, error: readError } = await supabase
    .from("payments")
    .select("booking_id, amount_cents, currency, status")
    .eq("stripe_checkout_session_id", orderId)
    .maybeSingle();

  if (readError) throw new Error(`Failed to read the payment: ${readError.message}`);
  if (!payment) return "unknown";
  if (payment.status === "paid") return "paid";

  let order = await getOrder(orderId);
  // Read now: the capture response may leave it out
  const locale = order.purchase_units?.[0]?.custom_id?.split(":")[1];

  if (order.status === "APPROVED") {
    // Don't charge once the hold has lapsed: the time may belong to somebody else.
    if (!(await keepHoldForCapture(payment.booking_id))) return "unpaid";

    const captured = await capture(orderId);
    if (!captured) return "unpaid";
    order = captured;
  }

  const charge = order.purchase_units?.[0]?.payments?.captures?.[0];
  if (!charge) return "unpaid";
  if (charge.status === "PENDING") return "processing";
  if (charge.status !== "COMPLETED") return "unpaid";

  const isExpectedAmount =
    charge.amount?.value === toPayPalAmount(payment.amount_cents) &&
    charge.amount.currency_code === payment.currency.toUpperCase();
  if (!isExpectedAmount) {
    console.error(`PayPal order ${orderId} was paid with an unexpected amount. Check it by hand.`);
    return "processing";
  }

  const { data: result, error } = await supabase.rpc("confirm_booking_payment", {
    p_session_id: orderId,
    p_payment_intent_id: charge.id,
  });
  if (error) throw new Error(`Failed to confirm the booking: ${error.message}`);

  if (result === "confirmed") {
    await sendBookingConfirmedEmails(payment.booking_id, isLocale(locale) ? locale : defaultLocale);
  }

  if (result === "slot_conflict") {
    console.error(`PayPal order ${orderId} was paid but the slot was taken. Refund or reschedule manually.`);
    await sendSlotConflictEmail(payment.booking_id);
  }

  return "paid";
}

/** Leaves enough time to finish the capture. False when the booking is no longer held. */
async function keepHoldForCapture(bookingId: string): Promise<boolean> {
  const supabase = createAdminClient();
  const now = Date.now();

  const { data: booking, error: readError } = await supabase
    .from("bookings")
    .select("expires_at")
    .eq("id", bookingId)
    .maybeSingle();
  if (readError) throw new Error(`Failed to read the hold: ${readError.message}`);
  if (!booking) return false;

  // The filters check the hold again, in case it changed since it was read
  const { data: held, error } = await supabase
    .from("bookings")
    .update({ expires_at: new Date(Math.max(Date.parse(booking.expires_at), now + CAPTURE_WINDOW_MS)).toISOString() })
    .eq("id", bookingId)
    .eq("status", "pending_payment")
    .gt("expires_at", new Date(now).toISOString())
    .select("id");
  if (error) throw new Error(`Failed to extend the hold: ${error.message}`);

  return held.length > 0;
}

/** Null when PayPal declined the payment. */
async function capture(orderId: string): Promise<PayPalOrder | null> {
  try {
    return await captureOrder(orderId);
  } catch (error) {
    if (!(error instanceof PayPalError)) throw error;
    // The webhook and the return page may get here at the same time
    if (error.issue === "ORDER_ALREADY_CAPTURED") return getOrder(orderId);
    if (DECLINED.has(error.issue)) return null;
    throw error;
  }
}
