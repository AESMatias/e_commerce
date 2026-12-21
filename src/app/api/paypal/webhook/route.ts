import { isPayPalConfigured, verifyWebhook } from "@/lib/paypal/client";
import { settlePayPalPayment } from "@/lib/paypal/settle";

export const runtime = "nodejs";

type PayPalEvent = {
  event_type?: string;
  resource?: { id?: string; supplementary_data?: { related_ids?: { order_id?: string } } };
};

/**
 * Finishes the payment of clients who approve it and never come back to the
 * site. A 500 makes PayPal send the event again later.
 */
export async function POST(request: Request) {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!isPayPalConfigured() || !webhookId) {
    return new Response("PayPal is not configured.", { status: 503 });
  }

  const payload = await request.text();

  let event: PayPalEvent;
  try {
    event = JSON.parse(payload) as PayPalEvent;
  } catch {
    return new Response("Invalid body.", { status: 400 });
  }

  try {
    if (!(await verifyWebhook(request.headers, payload, webhookId))) {
      return new Response("Invalid signature.", { status: 400 });
    }

    const orderId =
      event.event_type === "CHECKOUT.ORDER.APPROVED"
        ? event.resource?.id
        : event.event_type === "PAYMENT.CAPTURE.COMPLETED"
          ? event.resource?.supplementary_data?.related_ids?.order_id
          : undefined;

    // Orders from other sites on the same PayPal account come back as "unknown"
    const result = orderId ? await settlePayPalPayment(orderId) : "ignored";
    return Response.json({ received: true, result });
  } catch (error) {
    console.error("Failed to process the PayPal webhook", error);
    return new Response("Could not process the event.", { status: 500 });
  }
}
