import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';

/**
 * WhatsApp Business Platform, Cloud API (Meta), per Meta's docs:
 *   POST https://graph.facebook.com/{version}/{phone-number-id}/messages   (Bearer token)
 *   POST https://graph.facebook.com/{version}/{phone-number-id}/media      (multipart: messaging_product, type, file)
 *   Webhook signature: X-Hub-Signature-256: sha256=HMAC-SHA256(raw body, app secret) as hex
 *
 * Business-initiated messages must use templates approved in WhatsApp Manager.
 *
 * Env:
 *   WHATSAPP_PROVIDER        meta | log   (default log: messages are written to the API log, not sent)
 *   WHATSAPP_PHONE_NUMBER_ID the sending number's Phone number ID (WhatsApp Manager → API setup)
 *   WHATSAPP_ACCESS_TOKEN    a System User access token with whatsapp_business_messaging permission
 *   WHATSAPP_APP_SECRET      the Meta app's App secret (verifies webhooks)
 *   WHATSAPP_GRAPH_VERSION   default v27.0 (the version in Meta's current examples)
 */
export interface TemplateMessage {
  /** International number without "+", e.g. 919876543210. */
  to: string;
  template: string;
  language: string;
  bodyParams: string[];
  /** Media id of an uploaded PDF, for templates whose header is a document. */
  headerDocumentId?: string;
}

export interface WhatsAppSendResult {
  status: 'ACCEPTED' | 'LOGGED' | 'FAILED';
  provider: 'meta' | 'log';
  messageId?: string;
  errorCode?: string;
  error?: string;
  /** True for temporary failures (rate limits, Meta outages, network): worth retrying. */
  retryable?: boolean;
}

/** Meta error codes that are temporary. Everything else is permanent for that message. */
const RETRYABLE_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004]);

export function whatsappProvider(): 'meta' | 'log' {
  return (process.env.WHATSAPP_PROVIDER || 'log').toLowerCase() === 'meta' ? 'meta' : 'log';
}

@Injectable()
export class WhatsAppCloudClient {
  private readonly logger = new Logger(WhatsAppCloudClient.name);

  provider(): 'meta' | 'log' {
    return whatsappProvider();
  }

  /** True when messages really leave the building (provider meta, fully configured). */
  isLive(): boolean {
    return (
      this.provider() === 'meta' && Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN)
    );
  }

  private base(): string {
    const version = process.env.WHATSAPP_GRAPH_VERSION || 'v27.0';
    const root = (process.env.WHATSAPP_TEST_BASE_URL && process.env.NODE_ENV !== 'production'
      ? process.env.WHATSAPP_TEST_BASE_URL
      : 'https://graph.facebook.com'
    ).replace(/\/$/, '');
    return `${root}/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}`;
  }

  private parseError(status: number, json: any, fallback: string): Omit<WhatsAppSendResult, 'provider' | 'status'> {
    const e = json?.error;
    const code = typeof e?.code === 'number' ? e.code : undefined;
    const details = e?.error_data?.details;
    return {
      errorCode: code !== undefined ? String(code) : `HTTP_${status}`,
      error: [e?.message || fallback, details].filter(Boolean).join(' — '),
      retryable: code !== undefined ? RETRYABLE_CODES.has(code) : status >= 500 || status === 429,
    };
  }

  async sendTemplate(msg: TemplateMessage): Promise<WhatsAppSendResult> {
    if (this.provider() === 'log') {
      this.logger.log(
        `[not sent] WhatsApp template=${msg.template} lang=${msg.language} to=${msg.to} params=${JSON.stringify(msg.bodyParams)}` +
          (msg.headerDocumentId ? ` document=${msg.headerDocumentId}` : ''),
      );
      return { status: 'LOGGED', provider: 'log' };
    }
    if (!this.isLive()) {
      return {
        status: 'FAILED',
        provider: 'meta',
        errorCode: 'NOT_CONFIGURED',
        error: 'WhatsApp is not configured (WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN).',
        retryable: false,
      };
    }

    const components: any[] = [];
    if (msg.headerDocumentId) {
      components.push({ type: 'header', parameters: [{ type: 'document', document: { id: msg.headerDocumentId } }] });
    }
    if (msg.bodyParams.length) {
      components.push({ type: 'body', parameters: msg.bodyParams.map((text) => ({ type: 'text', text })) });
    }
    const body = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: `+${msg.to}`,
      type: 'template',
      template: { name: msg.template, language: { code: msg.language }, ...(components.length ? { components } : {}) },
    };

    try {
      const res = await fetch(`${this.base()}/messages`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok) {
        const err = this.parseError(res.status, json, `WhatsApp send failed with HTTP ${res.status}`);
        this.logger.warn(`WhatsApp send to ${msg.to} failed: ${err.errorCode} ${err.error}`);
        return { status: 'FAILED', provider: 'meta', ...err };
      }
      const messageId = json?.messages?.[0]?.id;
      if (!messageId) {
        return { status: 'FAILED', provider: 'meta', errorCode: 'NO_MESSAGE_ID', error: 'Meta accepted the request but returned no message id.', retryable: false };
      }
      return { status: 'ACCEPTED', provider: 'meta', messageId };
    } catch (err) {
      return { status: 'FAILED', provider: 'meta', errorCode: 'NETWORK', error: (err as Error)?.message || String(err), retryable: true };
    }
  }

  /** Uploads a PDF for use as a template document header. Media ids stay valid for 30 days. */
  async uploadDocument(pdf: Buffer, fileName: string): Promise<{ id?: string; errorCode?: string; error?: string; retryable?: boolean }> {
    if (this.provider() === 'log') {
      this.logger.log(`[not uploaded] WhatsApp document ${fileName} (${pdf.length} bytes)`);
      return { id: 'log-media' };
    }
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'application/pdf');
    form.append('file', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), fileName);
    try {
      const res = await fetch(`${this.base()}/media`, {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}` },
        body: form,
        signal: AbortSignal.timeout(60_000),
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok || !json?.id) return this.parseError(res.status, json, `Media upload failed with HTTP ${res.status}`);
      return { id: String(json.id) };
    } catch (err) {
      return { errorCode: 'NETWORK', error: (err as Error)?.message || String(err), retryable: true };
    }
  }

  /** Constant-time check of Meta's X-Hub-Signature-256 header against the raw body. */
  verifySignature(rawBody: string, header: string | undefined): boolean {
    const secret = process.env.WHATSAPP_APP_SECRET;
    if (!secret || !header || !header.startsWith('sha256=')) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(header.slice('sha256='.length));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

/**
 * Normalises a phone number to WhatsApp's international form without "+".
 * Indian 10-digit mobiles get 91; numbers already starting with a country code are kept.
 */
export function toWhatsAppNumber(input: string | null | undefined): string | null {
  const raw = String(input || '').trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) return digits;
  return null;
}
