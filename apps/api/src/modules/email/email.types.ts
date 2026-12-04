export type EmailProviderName = 'ses' | 'azure' | 'log';

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface EmailMessage {
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string[];
  subject: string;
  html: string;
  /** Plain-text alternative. Generated from the HTML when omitted. */
  text?: string;
  attachments?: EmailAttachment[];
}

/**
 * ACCEPTED means the provider took the message for delivery. It does not mean
 * the recipient received it: delivery and bounce status arrive later through
 * provider events (SES via SNS, Azure via Event Grid), which are not wired yet.
 * LOGGED means no real provider is configured and nothing left this server.
 */
export type EmailSendStatus = 'ACCEPTED' | 'LOGGED' | 'FAILED';

export interface EmailSendResult {
  status: EmailSendStatus;
  provider: EmailProviderName | 'none';
  /** The provider's id for the message (SES MessageId, Azure operation id). */
  providerMessageId?: string;
  error?: string;
}

export interface EmailProvider {
  readonly name: EmailProviderName;
  /** False when the provider's required settings are missing. */
  isConfigured(): boolean;
  /** Throws on failure; the service turns errors into a FAILED result. */
  send(message: EmailMessage, from: { address: string; name?: string }): Promise<EmailSendResult>;
}

/** Combined size limit we enforce for attachments (Azure caps a whole request at 10 MB). */
export const MAX_ATTACHMENT_BYTES = 7 * 1024 * 1024;
