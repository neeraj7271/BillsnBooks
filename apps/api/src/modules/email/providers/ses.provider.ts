import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { EmailMessage, EmailProvider, EmailSendResult } from '../email.types';

/**
 * Amazon SES (API v2).
 *
 * Env:
 *   SES_REGION (or AWS_REGION)   e.g. ap-south-1
 *   SES_FROM_ADDRESS             optional, overrides EMAIL_FROM_ADDRESS for SES
 *   SES_CONFIGURATION_SET        optional, for delivery/bounce events
 * Credentials come from the standard AWS chain: AWS_ACCESS_KEY_ID and
 * AWS_SECRET_ACCESS_KEY, a shared profile, or an IAM role on the host.
 */
export class SesEmailProvider implements EmailProvider {
  readonly name = 'ses' as const;
  private client: SESv2Client | null = null;

  private region(): string | undefined {
    return process.env.SES_REGION || process.env.AWS_REGION;
  }

  isConfigured(): boolean {
    return Boolean(this.region());
  }

  private getClient(): SESv2Client {
    if (!this.client) {
      this.client = new SESv2Client({ region: this.region() });
    }
    return this.client;
  }

  async send(message: EmailMessage, from: { address: string; name?: string }): Promise<EmailSendResult> {
    const address = process.env.SES_FROM_ADDRESS || from.address;
    const fromHeader = from.name ? `"${from.name.replace(/"/g, '')}" <${address}>` : address;

    const result = await this.getClient().send(
      new SendEmailCommand({
        FromEmailAddress: fromHeader,
        Destination: {
          ToAddresses: message.to,
          CcAddresses: message.cc,
          BccAddresses: message.bcc,
        },
        ReplyToAddresses: message.replyTo,
        ConfigurationSetName: process.env.SES_CONFIGURATION_SET || undefined,
        Content: {
          Simple: {
            Subject: { Data: message.subject, Charset: 'UTF-8' },
            Body: {
              Html: { Data: message.html, Charset: 'UTF-8' },
              Text: message.text ? { Data: message.text, Charset: 'UTF-8' } : undefined,
            },
            Attachments: message.attachments?.map((a) => ({
              FileName: a.filename,
              ContentType: a.contentType,
              RawContent: a.content,
              ContentDisposition: 'ATTACHMENT' as const,
              ContentTransferEncoding: 'BASE64' as const,
            })),
          },
        },
      }),
    );

    return { status: 'ACCEPTED', provider: this.name, providerMessageId: result.MessageId };
  }
}
