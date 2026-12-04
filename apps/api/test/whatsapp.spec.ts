import * as crypto from 'crypto';
import { WhatsAppCloudClient, toWhatsAppNumber } from '../src/modules/whatsapp/whatsapp-cloud.client';
import { hashShareToken } from '../src/modules/whatsapp/invoice-share.service';
import { istMonthStart } from '../src/modules/billing/billing-math';

describe('toWhatsAppNumber', () => {
  it.each([
    ['9876543210', '919876543210'],
    ['98765 43210', '919876543210'],
    ['09876543210', '919876543210'],
    ['+91 98765-43210', '919876543210'],
    ['919876543210', '919876543210'],
    ['0091 9876543210', '919876543210'],
    ['+1 415 555 0100', '14155550100'],
  ])('%s -> %s', (input, expected) => {
    expect(toWhatsAppNumber(input)).toBe(expected);
  });

  it.each([[''], [null], ['12345'], ['5876543210'], ['022 2345 6789'], ['+12']])('rejects %p', (input) => {
    expect(toWhatsAppNumber(input as any)).toBeNull();
  });
});

describe('WhatsAppCloudClient', () => {
  const saved = { ...process.env };
  const realFetch = global.fetch;
  let client: WhatsAppCloudClient;

  beforeEach(() => {
    client = new WhatsAppCloudClient();
    process.env.WHATSAPP_PROVIDER = 'meta';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
    process.env.WHATSAPP_ACCESS_TOKEN = 'token-abc';
    process.env.WHATSAPP_APP_SECRET = 'app-secret';
    delete process.env.WHATSAPP_GRAPH_VERSION;
    delete process.env.WHATSAPP_TEST_BASE_URL;
  });
  afterEach(() => {
    process.env = { ...saved };
    global.fetch = realFetch;
  });

  const mockFetch = (status: number, body: unknown) => {
    const fn = jest.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as any);
    global.fetch = fn as any;
    return fn;
  };

  it('defaults to the log provider and sends nothing', async () => {
    delete process.env.WHATSAPP_PROVIDER;
    const fn = mockFetch(200, {});
    const r = await client.sendTemplate({ to: '919876543210', template: 't', language: 'en', bodyParams: [] });
    expect(r).toEqual({ status: 'LOGGED', provider: 'log' });
    expect(fn).not.toHaveBeenCalled();
    expect(client.isLive()).toBe(false);
  });

  it('fails without retry when meta is chosen but not configured', async () => {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    const r = await client.sendTemplate({ to: '919876543210', template: 't', language: 'en', bodyParams: [] });
    expect(r).toMatchObject({ status: 'FAILED', errorCode: 'NOT_CONFIGURED', retryable: false });
  });

  it('posts a template with document header and body parameters', async () => {
    const fn = mockFetch(200, { messaging_product: 'whatsapp', contacts: [{ wa_id: '919876543210' }], messages: [{ id: 'wamid.ABC' }] });
    const r = await client.sendTemplate({
      to: '919876543210',
      template: 'invoice_with_pdf',
      language: 'en',
      bodyParams: ['Ravi', 'Sharma Traders'],
      headerDocumentId: 'media-1',
    });
    expect(r).toEqual({ status: 'ACCEPTED', provider: 'meta', messageId: 'wamid.ABC' });
    const [url, init] = fn.mock.calls[0] as any;
    expect(url).toBe('https://graph.facebook.com/v27.0/1234567890/messages');
    expect(init.headers.authorization).toBe('Bearer token-abc');
    expect(JSON.parse(init.body)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '+919876543210',
      type: 'template',
      template: {
        name: 'invoice_with_pdf',
        language: { code: 'en' },
        components: [
          { type: 'header', parameters: [{ type: 'document', document: { id: 'media-1' } }] },
          { type: 'body', parameters: [{ type: 'text', text: 'Ravi' }, { type: 'text', text: 'Sharma Traders' }] },
        ],
      },
    });
  });

  it('omits components for a template without variables', async () => {
    const fn = mockFetch(200, { messages: [{ id: 'wamid.X' }] });
    await client.sendTemplate({ to: '919876543210', template: 'hello_world', language: 'en_US', bodyParams: [] });
    expect(JSON.parse((fn.mock.calls[0] as any)[1].body).template).toEqual({ name: 'hello_world', language: { code: 'en_US' } });
  });

  it('marks rate limits as retryable', async () => {
    mockFetch(400, { error: { code: 130429, message: 'Rate limit hit' } });
    const r = await client.sendTemplate({ to: '919876543210', template: 't', language: 'en', bodyParams: [] });
    expect(r).toMatchObject({ status: 'FAILED', errorCode: '130429', retryable: true });
  });

  it('marks template errors as permanent and keeps Meta details', async () => {
    mockFetch(400, { error: { code: 132001, message: 'Template name does not exist in the translation', error_data: { details: 'template name (x) does not exist in en' } } });
    const r = await client.sendTemplate({ to: '919876543210', template: 'x', language: 'en', bodyParams: [] });
    expect(r).toMatchObject({ status: 'FAILED', errorCode: '132001', retryable: false });
    expect(r.error).toContain('does not exist in en');
  });

  it('treats 5xx without a code and network errors as retryable', async () => {
    mockFetch(503, null);
    expect(await client.sendTemplate({ to: '91', template: 't', language: 'en', bodyParams: [] })).toMatchObject({ errorCode: 'HTTP_503', retryable: true });
    global.fetch = jest.fn(async () => {
      throw new Error('ECONNRESET');
    }) as any;
    expect(await client.sendTemplate({ to: '91', template: 't', language: 'en', bodyParams: [] })).toMatchObject({ errorCode: 'NETWORK', retryable: true });
  });

  it('uploads a PDF as multipart and returns the media id', async () => {
    const fn = mockFetch(200, { id: 'media-77' });
    const r = await client.uploadDocument(Buffer.from('%PDF-1.4'), 'Invoice-1.pdf');
    expect(r).toEqual({ id: 'media-77' });
    const [url, init] = fn.mock.calls[0] as any;
    expect(url).toBe('https://graph.facebook.com/v27.0/1234567890/media');
    const form = init.body as FormData;
    expect(form.get('messaging_product')).toBe('whatsapp');
    expect(form.get('type')).toBe('application/pdf');
    expect((form.get('file') as File).name).toBe('Invoice-1.pdf');
  });

  it('ignores the test base URL in production', async () => {
    process.env.WHATSAPP_TEST_BASE_URL = 'http://localhost:4199';
    process.env.NODE_ENV = 'production';
    const fn = mockFetch(200, { messages: [{ id: 'w' }] });
    await client.sendTemplate({ to: '91', template: 't', language: 'en', bodyParams: [] });
    expect((fn.mock.calls[0] as any)[0]).toMatch(/^https:\/\/graph\.facebook\.com\//);
  });

  describe('verifySignature', () => {
    const body = '{"object":"whatsapp_business_account","entry":[]}';
    const sign = (secret: string, raw = body) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;

    it('accepts the correct signature', () => {
      expect(client.verifySignature(body, sign('app-secret'))).toBe(true);
    });
    it('rejects a wrong secret, a changed body, or a missing header', () => {
      expect(client.verifySignature(body, sign('other'))).toBe(false);
      expect(client.verifySignature(body + ' ', sign('app-secret'))).toBe(false);
      expect(client.verifySignature(body, undefined)).toBe(false);
      expect(client.verifySignature(body, 'sha1=abc')).toBe(false);
    });
    it('rejects everything when no app secret is configured', () => {
      delete process.env.WHATSAPP_APP_SECRET;
      expect(client.verifySignature(body, sign(''))).toBe(false);
    });
  });
});

describe('helpers', () => {
  it('hashes share tokens to 64 hex chars and never stores the token', () => {
    const h = hashShareToken('abc');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain('abc');
  });

  it('istMonthStart is midnight IST on the 1st', () => {
    // 1 Dec 2026 00:10 IST = 30 Nov 2026 18:40 UTC: already December in India.
    expect(istMonthStart(new Date('2026-11-30T18:40:00Z')).toISOString()).toBe('2026-11-30T18:30:00.000Z');
    // 30 Nov 2026 23:50 IST: still November.
    expect(istMonthStart(new Date('2026-11-30T18:20:00Z')).toISOString()).toBe('2026-10-31T18:30:00.000Z');
  });
});
