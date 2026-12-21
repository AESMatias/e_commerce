import "server-only";
import type { Locale } from "@/i18n/config";
import { sendBookingConfirmedEmails, sendSlotConflictEmail } from "@/lib/booking/notifications";
import type { SettleResult } from "@/lib/payments/checkout";
import { settlePayPalPayment } from "@/lib/paypal/settle";
import { getStripe, isStripeConfigured } from "@/lib/stripe/client";
import { createAdminClient } from "@/lib/supabase/admin";

/** Stripe session ids start like this, PayPal order ids never do. */
const STRIPE_SESSION = /^cs_/;

/**
 * Confirms a booking when the visitor returns from paying, instead of waiting
 * for the webhook. The webhook is still there for visitors who close the tab,
 * and both end in the same database function, which only confirms once.
 */
export async function verifyAndConfirmBooking(bookingId: string, locale: Locale): Promise<SettleResult> {
  try {
    const { data: payment, error } = await createAdminClient()
      .from("payments")
      .select("stripe_checkout_session_id, status")
      .eq("booking_id", bookingId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!payment) return "unknown";
    if (payment.status === "paid") return "paid";

    const reference = payment.stripe_checkout_session_id;
    return STRIPE_SESSION.test(reference)
      ? await settleStripePayment(reference, bookingId, locale)
      : await settlePayPalPayment(reference);
  } catch (error) {
    // The page keeps asking for a few seconds, so this gets another try
    console.error("Could not settle the payment from the return page", error);
    return "processing";
  }
}

async function settleStripePayment(sessionId: string, bookingId: string, locale: Locale): Promise<SettleResult> {
  if (!isStripeConfigured()) return "unpaid";

  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== "paid") return session.status === "complete" ? "processing" : "unpaid";

  const paymentIntentId =
    typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? null);

  const { data: result, error } = await createAdminClient().rpc("confirm_booking_payment", {
    p_session_id: session.id,
    p_payment_intent_id: paymentIntentId ?? undefined,
  });
  if (error) throw new Error(error.message);

  if (result === "confirmed") await sendBookingConfirmedEmails(bookingId, locale);

  if (result === "slot_conflict") {
    console.error(`Paid session ${session.id} could not be confirmed: the slot was taken.`);
    await sendSlotConflictEmail(bookingId);
  }

  return "paid";
}
