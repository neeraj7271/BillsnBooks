# WhatsApp setup (Meta WhatsApp Cloud API)

BillsnBooks sends WhatsApp messages from **one WhatsApp Business number that you (the platform) own**, on behalf of every business on the platform. Each message names the business that sent it.

What it sends:

| Message | When | Template |
|---|---|---|
| Invoice with the PDF attached | A user clicks **Send → Send on WhatsApp** on an issued invoice | `invoice_with_pdf` |
| Payment reminder | Collections → Send follow-up (WhatsApp), or an automatic reminder rule with WhatsApp turned on | `payment_reminder` |

Until `WHATSAPP_PROVIDER=meta` is set, nothing is sent: messages are written to the API log and shown as "Not sent".

## 1. Meta accounts (done once, by you)

1. Create a **Meta Business portfolio** at business.facebook.com, if you don't have one.
2. At developers.facebook.com create an app (type **Business**) and add the **WhatsApp** product.
3. In **WhatsApp Manager → Phone numbers**, add the number you'll send from. It must be able to receive an SMS or call for verification. A number already in use on the WhatsApp app needs extra steps; see Meta's docs before adding it.
4. Complete **Business verification** for the portfolio. Until then Meta limits how many customers you can message per day.
5. Add a **payment method** in WhatsApp Manager. Meta bills you per delivered message; see Meta's current WhatsApp pricing page for India rates.
6. In **Business settings → Users → System users**, create a system user, give it the app and the WhatsApp account, and generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`. Choose "never expires".

## 2. Server settings (`apps/api/.env`)

```
WHATSAPP_PROVIDER=meta
WHATSAPP_PHONE_NUMBER_ID=   # WhatsApp Manager → Phone numbers → "Phone number ID"
WHATSAPP_ACCESS_TOKEN=      # the system user token
WHATSAPP_APP_SECRET=        # App settings → Basic → App secret
WHATSAPP_WEBHOOK_VERIFY_TOKEN=   # any random string you choose
```

`APP_URL` must be the public address of the web app, **and reachable from the API server**: the API opens `APP_URL/i/...` in headless Chromium to print the invoice PDF.

## 3. Webhook (delivery status and STOP replies)

In the app's **WhatsApp → Configuration**:

- Callback URL: `https://<your API domain>/v1/whatsapp/webhook`
- Verify token: the same value as `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
- Subscribe to the **messages** field.

Without the webhook, messages still send, but stay at "Sent" (no Delivered / Read / Failed), and STOP replies aren't recorded.

## 4. Message templates (submit in WhatsApp Manager → Message templates)

Messages a business starts must use a template Meta has approved. Submit these two, category **Utility**, language **English** (code `en`). The wording below is a proposal: Meta reviews every template and may reject or re-categorise it. If you change names or language, update the `WHATSAPP_TEMPLATE_*` settings to match.

The variables must stay in this order, because the server fills them in that order.

### `invoice_with_pdf`

- **Header:** Media → **Document**. Upload any sample PDF for review.
- **Body:**

  ```
  Hello {{1}}, {{2}} has sent you invoice {{3}} dated {{4}} for {{5}}. The invoice is attached as a PDF. For any questions about this invoice, please contact the sender directly. Reply STOP to stop receiving these messages.
  ```

- Sample values: `Ravi Kumar`, `Sharma Traders`, `INV/2026-27/0042`, `3 Dec 2026`, `₹11,800.00`

### `payment_reminder`

- **Header:** none
- **Body:**

  ```
  Hello {{1}}, this is a payment reminder from {{2}}. Invoice {{3}} for {{4}} is due on {{5}}. If you have already paid, please ignore this message. For any questions, please contact the sender directly. Reply STOP to stop receiving these messages.
  ```

- Sample values: `Ravi Kumar`, `Sharma Traders`, `INV/2026-27/0042`, `₹11,800.00`, `10 Dec 2026 (overdue)`

`{{5}}` is the due date, with "(overdue)" or "(due today)" added when that applies.

## 5. Check it works

1. Restart the API and the worker.
2. Open an issued invoice → **Send** → enter your own mobile number → **Send on WhatsApp**.
3. The message should arrive with the PDF, and the dialog's history should move from Sending → Sent → Delivered → Read (the last two need the webhook).
4. If it shows **Failed**, the error from Meta is shown under it. Common ones:
   - `132001`: template name or language doesn't match an approved template
   - `132000`: wrong number of variables
   - `131026`: the number can't receive the message (not on WhatsApp, etc.)
   - `131047`: the 24-hour window has closed; this shouldn't happen with templates
   - `130429`, `131056`: rate limits; the server retries these automatically

## How the platform protects the number

- Each plan has a monthly WhatsApp allowance (Settings → Plan & Billing). Users get an error when it's used up; automatic reminders are skipped and recorded as "Not sent".
- A customer who replies **STOP** is never messaged again by any business on the platform until they reply **START**.
- Users are reminded to message only customers who expect it, because blocks and reports lower the number's quality rating with Meta.
