import { randomUUID } from 'crypto';
import { EmailClient } from '@azure/communication-email';
import { EmailMessage, EmailProvider, EmailSendResult } from '../email.types';

/**
 * Azure Communication Services Email.
 *
 * Env:
 *   AZURE_EMAIL_CONNECTION_STRING  from the Communication Services resource
 *   AZURE_EMAIL_FROM_ADDRESS       optional, overrides EMAIL_FROM_ADDRESS. Must be
 *                                  a sender on a domain verified in Azure, e.g.
 *                                  DoNotReply@mail.yourdomain.com. Azure sets the
 *                                  display name on the sender, not per message.
 */
export class AzureEmailProvider implements EmailProvider {
  readonly name = 'azure' as const;
  private client: EmailClient | null = null;

  isConfigured(): boolean {
    return Boolean(process.env.AZURE_EMAIL_CONNECTION_STRING);
  }

  private getClient(): EmailClient {
    if (!this.client) {
      this.client = new EmailClient(process.env.AZURE_EMAIL_CONNECTION_STRING as string);
    }
    return this.client;
  }

  async send(message: EmailMessage, from: { address: string; name?: string }): Promise<EmailSendResult> {
    const toList = (list?: string[]) => (list?.length ? list.map((address) => ({ address })) : undefined);

    // beginSend returns once Azure has accepted the message. We do not wait for
    // the operation to finish: that only reports Azure's hand-off, can take
    // several seconds, and is not proof of delivery either.
    // We choose the operation id ourselves so it is known even before Azure
    // reports back, and can be matched against Azure's delivery events later.
    const operationId = randomUUID();
    const poller = await this.getClient().beginSend({
      senderAddress: process.env.AZURE_EMAIL_FROM_ADDRESS || from.address,
      recipients: {
        to: toList(message.to) ?? [],
        cc: toList(message.cc),
        bcc: toList(message.bcc),
      },
      replyTo: toList(message.replyTo),
      content: {
        subject: message.subject,
        html: message.html,
        plainText: message.text,
      },
      attachments: message.attachments?.map((a) => ({
        name: a.filename,
        contentType: a.contentType,
        contentInBase64: a.content.toString('base64'),
      })),
    }, { operationId });

    // beginSend has already polled once; a rejected message (bad sender, bad
    // recipient) shows up here as a failed state.
    const state = poller.getOperationState();
    if (state.status === 'failed' || state.status === 'canceled') {
      const reason = (state.error as Error | undefined)?.message || state.result?.error?.message;
      throw new Error(`Azure email ${state.status}: ${reason || 'no reason given'}`);
    }
    return { status: 'ACCEPTED', provider: this.name, providerMessageId: operationId };
  }
}
