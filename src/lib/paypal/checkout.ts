import "server-only";
import { siteConfig } from "@/config/site";
import type { CreateCheckoutInput } from "@/lib/payments/checkout";
import { createOrder } from "@/lib/paypal/client";
import { createAdminClient } from "@/lib/supabase/admin";

const MAX_DESCRIPTION = 127;

/** 3000 to "30.00", the format PayPal uses for amounts. */
export function toPayPalAmount(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Creates the PayPal order for a booking deposit and returns the page where
 * the client approves it. Nothing is charged until settlePayPalPayment.
 */
export async function createPayPalCheckout(input: CreateCheckoutInput): Promise<string> {
  const { booking } = input;
  const returnUrl = `${input.origin}/booking/${booking.id}`;

  const order = await createOrder(
    {
      intent: "CAPTURE",
      purchase_units: [
        {
          // The language travels with the order, the webhook has no other way to know it
          custom_id: `${booking.id}:${input.locale}`,
          // PayPal refuses a second payment with the same invoice id
          invoice_id: booking.id,
          description: input.productName.slice(0, MAX_DESCRIPTION),
          amount: {
            currency_code: booking.currency.toUpperCase(),
            value: toPayPalAmount(booking.deposit_cents),
          },
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: siteConfig.name,
            locale: input.locale === "es" ? "es-ES" : "en-US",
            shipping_preference: "NO_SHIPPING",
            user_action: "PAY_NOW",
            return_url: `${returnUrl}?paid=1`,
            cancel_url: returnUrl,
          },
        },
      },
    },
    `order-${booking.id}`,
  );

  const approveUrl = order.links?.find((link) => link.rel === "payer-action" || link.rel === "approve")?.href;
  if (!approveUrl) {
    throw new Error("PayPal did not return an approval URL.");
  }

  // The stripe_* columns hold the reference of whichever provider took the payment
  const { error } = await createAdminClient().from("payments").insert({
    booking_id: booking.id,
    stripe_checkout_session_id: order.id,
    stripe_checkout_url: approveUrl,
    amount_cents: booking.deposit_cents,
    currency: booking.currency,
  });

  if (error) {
    throw new Error(`Failed to record the payment: ${error.message}`);
  }

  return approveUrl;
}
