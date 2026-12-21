import "server-only";

const API_BASE = {
  sandbox: "https://api-m.sandbox.paypal.com",
  live: "https://api-m.paypal.com",
} as const;

const TIMEOUT_MS = 15_000;

export class PayPalError extends Error {
  constructor(
    readonly status: number,
    /** PayPal's own code, such as ORDER_ALREADY_CAPTURED. */
    readonly issue: string,
    debugId = "",
  ) {
    super(`PayPal answered ${status} ${issue}${debugId ? ` (debug_id ${debugId})` : ""}`);
  }
}

/** Anything other than "live" is the sandbox, so a typo never charges anyone. */
export function getPayPalEnv(): keyof typeof API_BASE {
  return process.env.PAYPAL_ENV?.trim().toLowerCase() === "live" ? "live" : "sandbox";
}

export function isPayPalConfigured(): boolean {
  return Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
}

type ErrorBody = { name?: string; error?: string; debug_id?: string; details?: { issue?: string }[] };

async function readJson<T>(response: Response): Promise<T> {
  if (response.ok) return (await response.json()) as T;
  const body = (await response.json().catch(() => ({}))) as ErrorBody;
  throw new PayPalError(
    response.status,
    body.details?.[0]?.issue ?? body.name ?? body.error ?? "UNKNOWN",
    body.debug_id,
  );
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.value;

  const id = process.env.PAYPAL_CLIENT_ID;
  const secret = process.env.PAYPAL_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET.");

  const response = await fetch(`${API_BASE[getPayPalEnv()]}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const token = await readJson<{ access_token: string; expires_in: number }>(response);

  cachedToken = { value: token.access_token, expiresAt: Date.now() + (token.expires_in - 60) * 1000 };
  return token.access_token;
}

async function call<T>(path: string, init: { method: string; body?: string; requestId?: string }): Promise<T> {
  const response = await fetch(`${API_BASE[getPayPalEnv()]}${path}`, {
    method: init.method,
    headers: {
      authorization: `Bearer ${await getAccessToken()}`,
      "content-type": "application/json",
      prefer: "return=representation",
      // PayPal answers a repeated id with the first result instead of charging again
      ...(init.requestId ? { "paypal-request-id": init.requestId } : {}),
    },
    body: init.body,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return readJson<T>(response);
}

export type PayPalOrder = {
  id: string;
  /** CREATED, PAYER_ACTION_REQUIRED, APPROVED, COMPLETED or VOIDED */
  status: string;
  links?: { rel: string; href: string }[];
  purchase_units?: {
    custom_id?: string;
    payments?: {
      captures?: {
        id: string;
        /** COMPLETED, PENDING, DECLINED, FAILED, REFUNDED… */
        status: string;
        amount?: { value: string; currency_code: string };
      }[];
    };
  }[];
};

export function createOrder(body: unknown, requestId: string): Promise<PayPalOrder> {
  return call("/v2/checkout/orders", { method: "POST", body: JSON.stringify(body), requestId });
}

export function getOrder(orderId: string): Promise<PayPalOrder> {
  return call(`/v2/checkout/orders/${encodeURIComponent(orderId)}`, { method: "GET" });
}

/**
 * This is the call that moves the money. PayPal captures an order only once,
 * so it needs no request id. With one, a client who was declined and tries
 * another card could get the first answer again.
 */
export function captureOrder(orderId: string): Promise<PayPalOrder> {
  return call(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, { method: "POST" });
}

/** Asks PayPal whether a webhook is really theirs. The body goes back exactly as it came. */
export async function verifyWebhook(headers: Headers, rawBody: string, webhookId: string): Promise<boolean> {
  const names = ["auth-algo", "cert-url", "transmission-id", "transmission-sig", "transmission-time"];
  const fields: Record<string, string> = { webhook_id: webhookId };
  for (const name of names) {
    const value = headers.get(`paypal-${name}`);
    if (!value) return false;
    fields[name.replace("-", "_")] = value;
  }

  const result = await call<{ verification_status?: string }>("/v1/notifications/verify-webhook-signature", {
    method: "POST",
    body: `${JSON.stringify(fields).slice(0, -1)},"webhook_event":${rawBody}}`,
  });
  return result.verification_status === "SUCCESS";
}
