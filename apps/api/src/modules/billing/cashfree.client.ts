import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';

/**
 * Cashfree Payment Gateway (PG Orders API), per Cashfree's docs:
 *   POST {base}/orders, GET {base}/orders/{order_id}, GET {base}/orders/{order_id}/payments
 *   base: https://sandbox.cashfree.com/pg | https://api.cashfree.com/pg
 *   headers: x-client-id, x-client-secret, x-api-version
 *   webhook signature: base64(HMAC-SHA256(x-webhook-timestamp + rawBody, client secret))
 *
 * Env:
 *   CASHFREE_ENV            sandbox | production   (default sandbox)
 *   CASHFREE_CLIENT_ID      App ID from the Cashfree dashboard
 *   CASHFREE_CLIENT_SECRET  Secret key
 *   CASHFREE_API_VERSION    default 2025-01-01
 */
export interface CashfreeCreateOrderRequest {
  order_id: string;
  order_amount: number;
  order_currency: 'INR';
  customer_details: {
    customer_id: string;
    customer_name: string;
    customer_email: string;
    customer_phone: string;
  };
  order_meta?: { return_url?: string; notify_url?: string };
  order_note?: string;
  order_tags?: Record<string, string>;
}

export interface CashfreeOrder {
  cf_order_id?: string | number;
  order_id: string;
  order_amount: number;
  order_currency: string;
  order_status: 'ACTIVE' | 'PAID' | 'EXPIRED' | 'TERMINATED' | 'TERMINATION_REQUESTED' | string;
  payment_session_id?: string;
}

export interface CashfreePayment {
  cf_payment_id?: string | number;
  payment_status: 'SUCCESS' | 'NOT_ATTEMPTED' | 'FAILED' | 'USER_DROPPED' | 'VOID' | 'CANCELLED' | 'PENDING' | string;
  payment_amount?: number;
}

export class CashfreeApiError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

@Injectable()
export class CashfreeClient {
  private readonly logger = new Logger(CashfreeClient.name);

  mode(): 'sandbox' | 'production' {
    return (process.env.CASHFREE_ENV || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox';
  }

  isConfigured(): boolean {
    return Boolean(process.env.CASHFREE_CLIENT_ID && process.env.CASHFREE_CLIENT_SECRET);
  }

  private baseUrl(): string {
    // Local testing against a stand-in server only; never honoured in production.
    if (process.env.CASHFREE_TEST_BASE_URL && process.env.NODE_ENV !== 'production') {
      return process.env.CASHFREE_TEST_BASE_URL.replace(/\/$/, '');
    }
    return this.mode() === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    if (!this.isConfigured()) {
      throw new CashfreeApiError('Cashfree is not configured (CASHFREE_CLIENT_ID / CASHFREE_CLIENT_SECRET).', 503);
    }
    const headers: Record<string, string> = {
      'x-client-id': process.env.CASHFREE_CLIENT_ID as string,
      'x-client-secret': process.env.CASHFREE_CLIENT_SECRET as string,
      'x-api-version': process.env.CASHFREE_API_VERSION || '2025-01-01',
      accept: 'application/json',
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey;

    const res = await fetch(`${this.baseUrl()}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // non-JSON error page
    }
    if (!res.ok) {
      const message = json?.message || `Cashfree ${method} ${path} failed with HTTP ${res.status}`;
      this.logger.error(`${message} (code=${json?.code ?? '-'})`);
      throw new CashfreeApiError(message, res.status, json?.code);
    }
    return json as T;
  }

  createOrder(req: CashfreeCreateOrderRequest, idempotencyKey: string): Promise<CashfreeOrder> {
    return this.call<CashfreeOrder>('POST', '/orders', req, idempotencyKey);
  }

  getOrder(orderId: string): Promise<CashfreeOrder> {
    return this.call<CashfreeOrder>('GET', `/orders/${encodeURIComponent(orderId)}`);
  }

  getPayments(orderId: string): Promise<CashfreePayment[]> {
    return this.call<CashfreePayment[]>('GET', `/orders/${encodeURIComponent(orderId)}/payments`);
  }

  /** Constant-time check of a webhook's signature against the raw request body. */
  verifyWebhookSignature(rawBody: string, timestamp: string | undefined, signature: string | undefined): boolean {
    const secret = process.env.CASHFREE_CLIENT_SECRET;
    if (!secret || !timestamp || !signature) return false;
    const expected = crypto.createHmac('sha256', secret).update(timestamp + rawBody).digest('base64');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}
