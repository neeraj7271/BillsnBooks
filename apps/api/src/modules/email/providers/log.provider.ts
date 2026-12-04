import { Logger } from '@nestjs/common';
import { EmailMessage, EmailProvider, EmailSendResult } from '../email.types';

/**
 * Development provider: writes the email to the log and sends nothing.
 * Its result status is LOGGED, never ACCEPTED, so callers cannot mistake it
 * for a real send.
 */
export class LogEmailProvider implements EmailProvider {
  readonly name = 'log' as const;
  private readonly logger = new Logger('EmailLogProvider');

  isConfigured(): boolean {
    return true;
  }

  async send(message: EmailMessage, from: { address: string; name?: string }): Promise<EmailSendResult> {
    this.logger.log(
      `[not sent] from=${from.address} to=${message.to.join(',')} subject="${message.subject}" ` +
        `attachments=${message.attachments?.length ?? 0}\n${message.text ?? ''}`,
    );
    return { status: 'LOGGED', provider: this.name };
  }
}
