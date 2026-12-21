import "server-only";
import type { Locale } from "@/i18n/config";
import { createPayPalCheckout } from "@/lib/paypal/checkout";
import { getPayPalEnv, isPayPalConfigured } from "@/lib/paypal/client";
import { createDepositCheckout as createStripeCheckout } from "@/lib/stripe/checkout";
import { isStripeConfigured } from "@/lib/stripe/client";
import type { Tables } from "@/types/database";

export type CreateCheckoutInput = {
  booking: Tables<"bookings">;
  customerEmail: string;
  productName: string;
  productDescription: string;
  /** The hosted payment page is shown in the same language as the site. */
  locale: Locale;
  origin: string;
};

export type SettleResult =
  /** Charged. The booking says whether the time was secured. */
  | "paid"
  /** The provider has it but has not finished. */
  | "processing"
  /** Nothing was charged. */
  | "unpaid"
  | "unknown";

/**
 * PayPal takes every payment. Stripe is disabled but still here: to bring it
 * back, set PAYMENT_PROVIDER=stripe (test keys only, see lib/stripe/client).
 */
export function getPaymentProvider(): "paypal" | "stripe" {
  return process.env.PAYMENT_PROVIDER === "stripe" ? "stripe" : "paypal";
}

export function isPaymentConfigured(): boolean {
  return getPaymentProvider() === "stripe" ? isStripeConfigured() : isPayPalConfigured();
}

/** True while no real money moves. */
export function isTestPayment(): boolean {
  return getPaymentProvider() === "stripe" || getPayPalEnv() === "sandbox";
}

/** Returns the URL of the page where the client pays. */
export function createDepositCheckout(input: CreateCheckoutInput): Promise<string> {
  return getPaymentProvider() === "stripe" ? createStripeCheckout(input) : createPayPalCheckout(input);
}
