// PayPal payments for plan invoices, through PayPal Checkout (Orders API v2). The company approves the
// payment on PayPal's own page (PayPal account, or a card as a guest), comes back to BMERC, and the API
// captures the order and settles the invoice. Nothing is taken until the capture, so a person who leaves
// halfway pays nothing. Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET to turn it on, and PAYPAL_ENV=live
// for real money (anything else uses the PayPal Sandbox).

export const paypalOn = () => !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);

function base() {
  // PAYPAL_API_URL is for tests against a local fake; leave it unset in production.
  if (process.env.PAYPAL_API_URL) return process.env.PAYPAL_API_URL.replace(/\/$/, '');
  return process.env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

export class PaypalError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`PayPal answered ${status}`);
  }
}

let cached: { token: string; until: number } | null = null;

async function token(): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  const basic = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString('base64');
  const r = await fetch(`${base()}/v1/oauth2/token`, {
    method: 'POST',
    headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  const body = (await r.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!r.ok || !body?.access_token) throw new PaypalError(r.status, body);
  cached = { token: body.access_token, until: Date.now() + Math.max(60, (body.expires_in ?? 300) - 60) * 1000 };
  return cached.token;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, requestId?: string): Promise<T> {
  const headers = {
    authorization: `Bearer ${await token()}`,
    'content-type': 'application/json',
    ...(requestId ? { 'paypal-request-id': requestId } : {}),
  };
  const init: RequestInit = { method, headers };
  if (method === 'POST') init.body = JSON.stringify(body ?? {});
  const r = await fetch(`${base()}${path}`, init);
  const json = (await r.json().catch(() => null)) as T;
  if (!r.ok) throw new PaypalError(r.status, json);
  return json;
}

/** Minor units to PayPal's decimal string. Plan invoices are in USD (two decimals). */
export const toValue = (cents: number) => (cents / 100).toFixed(2);

export interface PaypalCapture {
  id: string;
  status: string;
  amount?: { currency_code: string; value: string };
}
export interface PaypalOrder {
  id: string;
  status: string;
  links?: Array<{ rel: string; href: string }>;
  purchase_units?: Array<{
    custom_id?: string;
    amount?: { currency_code: string; value: string };
    payments?: { captures?: PaypalCapture[] };
  }>;
}

export function createOrder(o: { invoiceId: string; description: string; currency: string; cents: number; returnUrl: string; cancelUrl: string }) {
  return call<PaypalOrder>('POST', '/v2/checkout/orders', {
    intent: 'CAPTURE',
    purchase_units: [{ custom_id: o.invoiceId, description: o.description.slice(0, 127), amount: { currency_code: o.currency, value: toValue(o.cents) } }],
    payment_source: {
      paypal: {
        experience_context: { brand_name: 'BMERC', user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING', return_url: o.returnUrl, cancel_url: o.cancelUrl },
      },
    },
  });
}

export const getOrder = (id: string) => call<PaypalOrder>('GET', `/v2/checkout/orders/${encodeURIComponent(id)}`);

/** Captures an approved order. The request id makes a retried capture return the first result instead of charging twice. */
export const captureOrder = (id: string) => call<PaypalOrder>('POST', `/v2/checkout/orders/${encodeURIComponent(id)}/capture`, {}, `bmerc-capture-${id}`);

/** The link that sends the payer to PayPal to approve the order. */
export const approveUrl = (o: PaypalOrder) => o.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href ?? null;

/** For tests: forget the cached access token. */
export const resetPaypalToken = () => {
  cached = null;
};
